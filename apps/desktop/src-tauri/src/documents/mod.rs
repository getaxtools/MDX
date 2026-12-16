mod device_names;
mod document_access;
mod document_error;
mod document_location;
mod document_reader;
mod document_writer;
mod granted_place;
mod lexical_path;
pub(crate) mod notes_app_folder_walk;
mod path_status;
mod text_decoding;
mod text_encoding;

pub use device_names::is_reserved_device_name;
pub use document_access::{DocumentAccessList, is_too_broad_to_grant, names_a_notes_app_folder};
pub use document_error::DocumentError;
pub use document_location::{
    DocumentLocation, canonical_key_of, locate_document, location_of_resolved_path,
};
pub use document_reader::{
    MAX_DOCUMENT_BYTES, OpenedDocument, is_markdown_path, modified_at_ms, modified_at_ms_of,
    open_allowed_document, open_allowed_document_as, read_located_text_file,
};
pub use document_writer::{
    copy_document, validated_file_name, with_markdown_extension, write_bytes_atomically,
    write_text_atomically,
};
pub use granted_place::{GrantRecorder, GrantedPlace, GrantedPlaceKind, MAX_PLACES_PER_FILE};
pub use lexical_path::{is_lexically_inside, lexical_key, names_network_location};
pub use notes_app_folder_walk::passes_through_a_notes_app_folder;
pub use path_status::{PathStatus, status_of_path};
pub use text_decoding::{
    DecodedText, LineEnding, decode_document_bytes, decode_document_bytes_as, detect_line_ending,
    encoding_for_label,
};
pub use text_encoding::encode_document_text;
