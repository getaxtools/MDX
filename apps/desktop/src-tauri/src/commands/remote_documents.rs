use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{State, WebviewWindow};

use crate::documents::{LineEnding, detect_line_ending};
use crate::remote_documents::{
    DocumentRequest, FetchOutcome, RemoteError, RemoteFetcher, RemoteRequests, Validators,
    is_sendable_validator,
};

const MAX_REQUEST_ID_LENGTH: usize = 64;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemoteDocumentRequest {
    /// Chosen by the window, so it can cancel the request while it runs.
    request_id: String,
    address: String,
    /// The validators of a stored copy, for a refresh that asks only for a changed document.
    #[serde(default)]
    etag: Option<String>,
    #[serde(default)]
    last_modified: Option<String>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum RemoteDocumentAnswer {
    #[serde(rename_all = "camelCase")]
    Fetched {
        final_address: String,
        text: String,
        encoding: &'static str,
        has_byte_order_mark: bool,
        has_decoding_errors: bool,
        line_ending: LineEnding,
        etag: Option<String>,
        last_modified: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    NotModified {
        etag: Option<String>,
        last_modified: Option<String>,
    },
}

/// Fetches a web document; only `https` addresses on public hosts, with every limit applied in Rust.
#[tauri::command]
pub async fn fetch_remote_document(
    request: RemoteDocumentRequest,
    window: WebviewWindow,
    requests: State<'_, Arc<RemoteRequests>>,
) -> Result<RemoteDocumentAnswer, RemoteError> {
    let requests = Arc::clone(&requests);
    fetch_for_window(&requests, window.label(), request).await
}

/// Stops a running fetch of this window at once; an id that is not running is ignored.
#[tauri::command]
pub fn cancel_remote_request(
    request_id: String,
    window: WebviewWindow,
    requests: State<'_, Arc<RemoteRequests>>,
) -> Result<(), RemoteError> {
    requests.cancel(window.label(), validated_request_id(&request_id)?);
    Ok(())
}

async fn fetch_for_window<F: RemoteFetcher>(
    requests: &RemoteRequests<F>,
    window: &str,
    request: RemoteDocumentRequest,
) -> Result<RemoteDocumentAnswer, RemoteError> {
    let request_id = validated_request_id(&request.request_id)?.to_owned();
    let document_request = DocumentRequest {
        address: request.address,
        validators: Validators {
            etag: validated_validator(request.etag)?,
            last_modified: validated_validator(request.last_modified)?,
        },
    };
    let outcome = requests
        .fetch(window, &request_id, &document_request)
        .await?;
    Ok(answer_of(outcome))
}

fn validated_request_id(request_id: &str) -> Result<&str, RemoteError> {
    let is_valid = !request_id.is_empty()
        && request_id.len() <= MAX_REQUEST_ID_LENGTH
        && request_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    is_valid
        .then_some(request_id)
        .ok_or(RemoteError::InvalidRequest)
}

/// Printable ASCII only, so a validator can never add a header line to the request.
fn validated_validator(value: Option<String>) -> Result<Option<String>, RemoteError> {
    let Some(text) = value else {
        return Ok(None);
    };
    if is_sendable_validator(&text) {
        Ok(Some(text))
    } else {
        Err(RemoteError::InvalidRequest)
    }
}

fn answer_of(outcome: FetchOutcome) -> RemoteDocumentAnswer {
    match outcome {
        FetchOutcome::Fetched(document) => RemoteDocumentAnswer::Fetched {
            final_address: document.final_address,
            line_ending: detect_line_ending(&document.decoded.text),
            text: document.decoded.text,
            encoding: document.decoded.encoding,
            has_byte_order_mark: document.decoded.has_byte_order_mark,
            has_decoding_errors: document.decoded.has_decoding_errors,
            etag: document.validators.etag,
            last_modified: document.validators.last_modified,
        },
        FetchOutcome::NotModified(validators) => RemoteDocumentAnswer::NotModified {
            etag: validators.etag,
            last_modified: validators.last_modified,
        },
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::remote_documents::{FixtureFetcher, MAX_VALIDATOR_LENGTH, UrlPolicy};

    fn requests() -> RemoteRequests<FixtureFetcher> {
        RemoteRequests::new(FixtureFetcher::for_ui_tests(), UrlPolicy::default())
    }

    fn request_from(value: serde_json::Value) -> RemoteDocumentRequest {
        serde_json::from_value(value).unwrap()
    }

    fn answer(
        requests: &RemoteRequests<FixtureFetcher>,
        value: serde_json::Value,
    ) -> Result<RemoteDocumentAnswer, RemoteError> {
        tauri::async_runtime::block_on(fetch_for_window(requests, "main", request_from(value)))
    }

    #[test]
    fn answers_a_fetched_document_with_its_text_and_validators() {
        let fetched = answer(
            &requests(),
            json!({ "requestId": "r1", "address": "https://fixtures.mdx.test/moved.md" }),
        )
        .unwrap();

        let serialized = serde_json::to_value(&fetched).unwrap();

        assert_eq!(serialized["outcome"], "fetched");
        assert_eq!(
            serialized["finalAddress"],
            "https://fixtures.mdx.test/docs/guide.md"
        );
        assert_eq!(serialized["etag"], "\"guide-v1\"");
        assert_eq!(serialized["lastModified"], "Tue, 01 Dec 2026 10:00:00 GMT");
        assert_eq!(serialized["encoding"], "UTF-8");
        assert_eq!(serialized["lineEnding"], "lf");
        assert!(serialized["text"].as_str().unwrap().starts_with("# Guide"));
    }

    #[test]
    fn refresh_with_no_changes_answers_not_modified() {
        let refreshed = answer(
            &requests(),
            json!({
                "requestId": "r1",
                "address": "https://fixtures.mdx.test/docs/guide.md",
                "etag": "\"guide-v1\""
            }),
        );

        assert_eq!(
            refreshed,
            Ok(RemoteDocumentAnswer::NotModified {
                etag: Some("\"guide-v1\"".into()),
                last_modified: Some("Tue, 01 Dec 2026 10:00:00 GMT".into()),
            })
        );
        assert_eq!(
            serde_json::to_value(refreshed.unwrap()).unwrap()["outcome"],
            "notModified"
        );
    }

    #[test]
    fn maps_a_failed_fetch_to_an_error_code_for_the_window() {
        let failure = answer(
            &requests(),
            json!({ "requestId": "r1", "address": "https://fixtures.mdx.test/missing.md" }),
        )
        .unwrap_err();

        assert_eq!(
            serde_json::to_value(failure).unwrap(),
            json!({ "code": "notFound" })
        );
    }

    #[test]
    fn refuses_invalid_request_ids_before_any_request() {
        let requests = requests();
        let too_long = "a".repeat(MAX_REQUEST_ID_LENGTH + 1);
        for request_id in ["", " ", "r 1", "r/1", "r\n1", "é", too_long.as_str()] {
            let result = answer(
                &requests,
                json!({ "requestId": request_id, "address": "https://fixtures.mdx.test/README.md" }),
            );

            assert_eq!(result, Err(RemoteError::InvalidRequest), "{request_id:?}");
        }
        assert!(requests.fetcher().requests().is_empty());
    }

    #[test]
    fn refuses_validators_that_could_break_a_header_or_are_too_long() {
        let requests = requests();
        let too_long = "a".repeat(MAX_VALIDATOR_LENGTH + 1);
        for validator in [
            "",
            "  ",
            "\"a\"\r\nCookie: x=1",
            "\"tag\u{7f}\"",
            "\"é\"",
            too_long.as_str(),
        ] {
            for field in ["etag", "lastModified"] {
                let result = answer(
                    &requests,
                    json!({
                        "requestId": "r1",
                        "address": "https://fixtures.mdx.test/docs/guide.md",
                        field: validator
                    }),
                );

                assert_eq!(
                    result,
                    Err(RemoteError::InvalidRequest),
                    "{field} {validator:?}"
                );
            }
        }
        assert!(requests.fetcher().requests().is_empty());
    }

    #[test]
    fn refuses_an_invalid_address_with_its_reason_before_any_request() {
        let requests = requests();
        let too_long = format!("https://fixtures.mdx.test/{}", "a".repeat(2048));
        let cases = [
            ("http://fixtures.mdx.test/a.md", RemoteError::NotHttps),
            (
                "https://u:p@fixtures.mdx.test/a.md",
                RemoteError::HasUserInfo,
            ),
            ("https://localhost/a.md", RemoteError::LocalNetwork),
            ("not an address", RemoteError::NotHttps),
            (too_long.as_str(), RemoteError::AddressTooLong),
        ];
        for (address, expected) in cases {
            let result = answer(&requests, json!({ "requestId": "r1", "address": address }));

            assert_eq!(result, Err(expected), "{address}");
        }
        assert!(requests.fetcher().requests().is_empty());
    }

    #[test]
    fn refuses_unknown_fields_and_missing_ones() {
        let unknown = serde_json::from_value::<RemoteDocumentRequest>(json!({
            "requestId": "r1",
            "address": "https://fixtures.mdx.test/README.md",
            "cookie": "x=1"
        }));
        let missing = serde_json::from_value::<RemoteDocumentRequest>(json!({ "requestId": "r1" }));

        assert!(unknown.is_err());
        assert!(missing.is_err());
    }

    #[test]
    fn accepts_request_ids_of_letters_digits_dashes_and_underscores() {
        for request_id in ["r1", "0b6c7f2e-4a1d-4c55-9a0e-9f0d1f2a3b4c", "fetch_2"] {
            assert_eq!(validated_request_id(request_id), Ok(request_id));
        }
    }
}
