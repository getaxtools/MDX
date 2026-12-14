use encoding_rs::{Encoding, REPLACEMENT};
use thiserror::Error;

use crate::documents::{
    DecodedText, decode_document_bytes, decode_document_bytes_as, encoding_for_label,
};

pub const MAX_DOCUMENT_BYTES: u64 = 20 * 1024 * 1024;

const MARKDOWN_EXTENSIONS: [&str; 5] = [".md", ".markdown", ".mdown", ".mkd", ".mdx"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum ResponseRefusal {
    #[error("the document is larger than the limit")]
    TooLarge,
    #[error("the announced size is not a number")]
    InvalidLength,
    #[error("the address is a web page, not a Markdown file")]
    WebPage,
    #[error("the address is not a Markdown or text file")]
    NotMarkdown,
    #[cfg_attr(
        not(test),
        expect(
            dead_code,
            reason = "the protocol serves web pictures once consent is asked for"
        )
    )]
    #[error("the address is not a picture the app can show")]
    NotAnImage,
}

/// Refuses at once when the server announces more than the limit; `Content-Encoding` is not read here.
pub fn check_declared_length(
    content_length: Option<&str>,
    limit: u64,
) -> Result<(), ResponseRefusal> {
    let Some(announced) = content_length else {
        return Ok(());
    };
    let digits = announced.trim();
    if digits.is_empty() || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(ResponseRefusal::InvalidLength);
    }
    match digits.parse::<u64>() {
        Ok(length) if length <= limit => Ok(()),
        _ => Err(ResponseRefusal::TooLarge),
    }
}

/// Counts the bytes of a body as they arrive and refuses the chunk that passes the limit.
#[derive(Debug)]
pub struct StreamCap {
    received: u64,
    limit: u64,
}

impl StreamCap {
    pub fn new(limit: u64) -> Self {
        Self { received: 0, limit }
    }

    pub fn accept_chunk(&mut self, chunk_length: usize) -> Result<(), ResponseRefusal> {
        let chunk = u64::try_from(chunk_length).unwrap_or(u64::MAX);
        self.received = self.received.saturating_add(chunk);
        if self.received > self.limit {
            return Err(ResponseRefusal::TooLarge);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AcceptedType {
    /// The character set the server named, when it is one the decoder knows.
    pub charset: Option<&'static Encoding>,
}

/// Whether a response of this type may be shown as a document; `path_and_query` is the final address.
pub fn check_content_type(
    content_type: Option<&str>,
    path_and_query: &str,
) -> Result<AcceptedType, ResponseRefusal> {
    let header = content_type.ok_or(ResponseRefusal::NotMarkdown)?;
    let mut parts = header.split(';');
    let media_type = parts.next().unwrap_or_default().trim().to_ascii_lowercase();
    match media_type.as_str() {
        "text/markdown" | "text/x-markdown" | "text/plain" => {}
        "text/html" | "application/xhtml+xml" => return Err(ResponseRefusal::WebPage),
        "application/octet-stream" if names_markdown_file(path_and_query) => {}
        _ => return Err(ResponseRefusal::NotMarkdown),
    }
    Ok(AcceptedType {
        charset: parts.find_map(charset_of_parameter),
    })
}

fn charset_of_parameter(parameter: &str) -> Option<&'static Encoding> {
    let (name, value) = parameter.split_once('=')?;
    if !name.trim().eq_ignore_ascii_case("charset") {
        return None;
    }
    // Labels that map to the replacement decoder would turn the whole text into U+FFFD.
    encoding_for_label(value.trim().trim_matches('"')).filter(|encoding| *encoding != REPLACEMENT)
}

/// The path ends in a Markdown extension, or it is an items address whose `path` option does.
fn names_markdown_file(path_and_query: &str) -> bool {
    let (path, query) = path_and_query
        .split_once('?')
        .unwrap_or((path_and_query, ""));
    has_markdown_extension(path)
        || (path.ends_with("/items")
            && form_urlencoded::parse(query.as_bytes())
                .any(|(name, value)| name == "path" && has_markdown_extension(&value)))
}

fn has_markdown_extension(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    MARKDOWN_EXTENSIONS
        .iter()
        .any(|extension| lower.ends_with(extension))
}

/// Decodes with the server's character set, else with the detection used for local files.
pub fn decode_response_body(bytes: &[u8], charset: Option<&'static Encoding>) -> DecodedText {
    match charset {
        Some(encoding) => decode_document_bytes_as(bytes, encoding),
        None => decode_document_bytes(bytes),
    }
}

#[cfg(test)]
mod tests {
    use encoding_rs::{UTF_8, UTF_16LE, WINDOWS_1252};

    use super::*;

    const LIMIT: usize = MAX_DOCUMENT_BYTES as usize;

    #[test]
    fn allows_a_missing_or_small_announced_length() {
        for header in [
            None,
            Some("0"),
            Some("1"),
            Some("20971520"),
            Some(" 100 "),
            Some("007"),
        ] {
            assert_eq!(
                check_declared_length(header, MAX_DOCUMENT_BYTES),
                Ok(()),
                "{header:?}"
            );
        }
    }

    #[test]
    fn refuses_an_announced_length_over_20_mb_at_once() {
        for header in [
            "20971521",
            "52428800",
            "18446744073709551615",
            "99999999999999999999999",
        ] {
            assert_eq!(
                check_declared_length(Some(header), MAX_DOCUMENT_BYTES),
                Err(ResponseRefusal::TooLarge),
                "{header}"
            );
        }
    }

    #[test]
    fn refuses_an_announced_length_that_is_not_a_plain_number() {
        for header in [
            "", " ", "abc", "-1", "+5", "1.5", "1,2", "0x10", "1 2", "١٢",
        ] {
            assert_eq!(
                check_declared_length(Some(header), MAX_DOCUMENT_BYTES),
                Err(ResponseRefusal::InvalidLength),
                "{header:?}"
            );
        }
    }

    #[test]
    fn accepts_a_body_of_exactly_20_mb_in_one_chunk() {
        assert_eq!(
            StreamCap::new(MAX_DOCUMENT_BYTES).accept_chunk(LIMIT),
            Ok(())
        );
    }

    #[test]
    fn refuses_a_body_one_byte_over_20_mb_in_one_chunk() {
        assert_eq!(
            StreamCap::new(MAX_DOCUMENT_BYTES).accept_chunk(LIMIT + 1),
            Err(ResponseRefusal::TooLarge)
        );
    }

    #[test]
    fn accepts_chunks_that_add_up_to_exactly_20_mb_and_refuses_the_next_byte() {
        let mut cap = StreamCap::new(MAX_DOCUMENT_BYTES);
        for _ in 0..4 {
            assert_eq!(cap.accept_chunk(LIMIT / 4), Ok(()));
        }
        assert_eq!(cap.accept_chunk(1), Err(ResponseRefusal::TooLarge));
        let mut cap = StreamCap::new(MAX_DOCUMENT_BYTES);
        assert_eq!(cap.accept_chunk(LIMIT - 1), Ok(()));
        assert_eq!(cap.accept_chunk(1), Ok(()));
        assert_eq!(cap.accept_chunk(1), Err(ResponseRefusal::TooLarge));
    }

    #[test]
    fn keeps_refusing_after_the_limit_was_passed() {
        let mut cap = StreamCap::new(MAX_DOCUMENT_BYTES);
        assert!(cap.accept_chunk(LIMIT + 1).is_err());
        assert_eq!(cap.accept_chunk(0), Err(ResponseRefusal::TooLarge));
        assert_eq!(cap.accept_chunk(1), Err(ResponseRefusal::TooLarge));
    }

    #[test]
    fn refuses_an_announced_length_over_a_smaller_limit() {
        let smaller = 10 * 1024 * 1024;
        assert_eq!(check_declared_length(Some("10485760"), smaller), Ok(()));
        assert_eq!(
            check_declared_length(Some("10485761"), smaller),
            Err(ResponseRefusal::TooLarge)
        );
        assert_eq!(
            check_declared_length(Some("10485761"), MAX_DOCUMENT_BYTES),
            Ok(())
        );
    }

    #[test]
    fn refuses_a_body_over_a_smaller_limit() {
        let smaller = 10 * 1024 * 1024;
        let mut cap = StreamCap::new(smaller);
        assert_eq!(cap.accept_chunk(smaller as usize), Ok(()));
        assert_eq!(cap.accept_chunk(1), Err(ResponseRefusal::TooLarge));
    }

    #[test]
    fn counts_empty_chunks_and_never_overflows() {
        let mut cap = StreamCap::new(MAX_DOCUMENT_BYTES);
        for _ in 0..1000 {
            assert_eq!(cap.accept_chunk(0), Ok(()));
        }
        assert_eq!(cap.accept_chunk(usize::MAX), Err(ResponseRefusal::TooLarge));
        assert_eq!(cap.accept_chunk(usize::MAX), Err(ResponseRefusal::TooLarge));
    }

    fn accepted(content_type: &str, path_and_query: &str) -> AcceptedType {
        check_content_type(Some(content_type), path_and_query)
            .unwrap_or_else(|refusal| panic!("{content_type} {path_and_query}: {refusal:?}"))
    }

    fn refusal(content_type: Option<&str>, path_and_query: &str) -> ResponseRefusal {
        check_content_type(content_type, path_and_query).expect_err(path_and_query)
    }

    #[test]
    fn accepts_markdown_and_plain_text_for_any_address() {
        for content_type in [
            "text/markdown",
            "text/x-markdown",
            "text/plain",
            "TEXT/Markdown",
            " text/plain ",
            "text/plain ; charset=utf-8",
            "text/markdown; variant=GFM",
        ] {
            accepted(content_type, "/anything");
        }
    }

    #[test]
    fn accepts_generic_binary_data_only_for_an_address_with_a_markdown_extension() {
        for path in [
            "/a.md",
            "/dir/README.MD",
            "/a.markdown",
            "/a.mdown",
            "/a.mkd",
            "/a.mdx",
            "/a.md?raw=1",
            "/a.Md?x=a.txt",
        ] {
            accepted("application/octet-stream", path);
        }
        for path in [
            "/",
            "/a.txt",
            "/md",
            "/a.md.exe",
            "/a.mdz",
            "/a?file=x.md",
            "/a/b.md/c",
            "/a.json?x=.md",
        ] {
            assert_eq!(
                refusal(Some("application/octet-stream"), path),
                ResponseRefusal::NotMarkdown,
                "{path}"
            );
        }
    }

    #[test]
    fn reads_the_markdown_file_of_an_items_address_from_its_path_option() {
        let items = "/org/proj/_apis/git/repositories/repo/items";
        accepted(
            "application/octet-stream",
            &format!("{items}?path=/README.md&api-version=7.1"),
        );
        accepted(
            "application/octet-stream",
            &format!("{items}?path=%2Fdocs%2Fguide.markdown"),
        );
        for query in [
            "?path=/image.png",
            "?api-version=7.1",
            "?other=/README.md",
            "",
        ] {
            assert_eq!(
                refusal(Some("application/octet-stream"), &format!("{items}{query}")),
                ResponseRefusal::NotMarkdown,
                "{query}"
            );
        }
        assert_eq!(
            refusal(Some("application/octet-stream"), "/files?path=/README.md"),
            ResponseRefusal::NotMarkdown
        );
    }

    #[test]
    fn refuses_web_pages_even_when_the_address_looks_like_markdown() {
        for content_type in [
            "text/html",
            "TEXT/HTML; charset=utf-8",
            "application/xhtml+xml",
            "application/xhtml+xml; charset=utf-8",
        ] {
            assert_eq!(
                refusal(Some(content_type), "/README.md"),
                ResponseRefusal::WebPage,
                "{content_type}"
            );
        }
    }

    #[test]
    fn refuses_every_other_type_and_a_missing_type() {
        for content_type in [
            "application/json",
            "image/png",
            "application/pdf",
            "text/css",
            "text/xml",
            "application/x-markdown",
            "text/markdown-x",
            "text/plainish",
            "text",
            "text/",
            "",
            ";",
            "multipart/form-data; boundary=x",
            "text/plain, text/html",
            "application/octet-stream-x",
        ] {
            assert_eq!(
                refusal(Some(content_type), "/README.md"),
                ResponseRefusal::NotMarkdown,
                "{content_type:?}"
            );
        }
        assert_eq!(refusal(None, "/README.md"), ResponseRefusal::NotMarkdown);
    }

    #[test]
    fn passes_the_charset_the_server_names_to_the_decoder() {
        assert_eq!(
            accepted("text/plain; charset=windows-1252", "/a").charset,
            Some(WINDOWS_1252)
        );
        assert_eq!(
            accepted("text/markdown;charset=\"UTF-8\"", "/a").charset,
            Some(UTF_8)
        );
        assert_eq!(
            accepted("text/plain; format=flowed; Charset=ISO-8859-1", "/a").charset,
            Some(WINDOWS_1252)
        );
        assert_eq!(
            accepted("text/plain; charset=utf-16", "/a").charset,
            Some(UTF_16LE)
        );
    }

    #[test]
    fn leaves_detection_to_the_decoder_when_the_charset_is_missing_or_unusable() {
        for content_type in [
            "text/plain",
            "text/plain; charset=",
            "text/plain; charset=nonsense",
            "text/plain; charset=iso-2022-kr",
            "text/plain; charset=hz-gb-2312",
            "text/plain; charset=replacement",
            "text/plain; charsets=utf-8",
        ] {
            assert_eq!(accepted(content_type, "/a").charset, None, "{content_type}");
        }
    }

    #[test]
    fn decodes_a_windows_1252_body_with_the_named_character_set() {
        let body = b"# Caf\xE9 \x93quoted\x94 \x80 5";
        let decoded = decode_response_body(body, Some(WINDOWS_1252));
        assert_eq!(decoded.text, "# Café \u{201c}quoted\u{201d} € 5");
        assert_eq!(decoded.encoding, "windows-1252");
        assert!(!decoded.has_decoding_errors);
    }

    #[test]
    fn detects_the_encoding_like_a_local_file_when_no_charset_is_named() {
        let utf16: Vec<u8> = [0xFF, 0xFE]
            .into_iter()
            .chain("# Hi".encode_utf16().flat_map(u16::to_le_bytes))
            .collect();
        let decoded = decode_response_body(&utf16, None);
        assert_eq!(
            (decoded.text.as_str(), decoded.has_byte_order_mark),
            ("# Hi", true)
        );
        assert_eq!(
            decode_response_body("# naïve".as_bytes(), None).text,
            "# naïve"
        );
    }

    #[test]
    fn drops_a_utf8_byte_order_mark_when_utf8_is_named_and_flags_bad_bytes() {
        let decoded = decode_response_body(b"\xEF\xBB\xBF# A", Some(UTF_8));
        assert_eq!(
            (decoded.text.as_str(), decoded.has_byte_order_mark),
            ("# A", true)
        );
        let broken = decode_response_body(b"# A\xFF", Some(UTF_8));
        assert!(broken.has_decoding_errors);
    }
}
