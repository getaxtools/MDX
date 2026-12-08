mod menu_labels;
pub mod recent_files_menu;
mod view_menu_state;

use crate::commands::spec_project_link::is_invisible_or_reordering;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::menu::{
    CheckMenuItem, CheckMenuItemBuilder, Menu, MenuEvent, MenuItem, MenuItemBuilder, MenuItemKind,
    PredefinedMenuItem, Submenu, SubmenuBuilder,
};

use tauri::{App, AppHandle, Emitter, Manager, State, Wry};

pub use menu_labels::MenuLabels;
pub use view_menu_state::ViewMenuState;

use crate::app_windows::{OpenWindows, save_open_windows, target_window_label};
use crate::documents::DocumentError;
use crate::open_requests::are_outside_addresses_offered;
use crate::storage::WorkspaceDatabase;
use recent_files_menu::{RecentMenuContents, fill_recent_menu};
use view_menu_state::{
    EDITING_MODE_ITEM_PREFIX, READING_WIDTH_ITEM_PREFIX, THEME_ITEM_PREFIX,
    TOGGLE_HIDDEN_CHARACTERS_ITEM_ID, TOGGLE_OUTLINE_ITEM_ID, TOGGLE_PREVIEW_BESIDE_EDITOR_ITEM_ID,
    TOGGLE_SIDEBAR_ITEM_ID, TOGGLE_SOURCE_VIEW_ITEM_ID, TOGGLE_STATUS_BAR_ITEM_ID,
    TOGGLE_TOOLBAR_ITEM_ID, TYPOGRAPHY_ITEM_PREFIX,
};

pub const MENU_COMMAND_EVENT: &str = "menu-command";
const EXIT_ITEM_ID: &str = "exit";

struct CheckChoices {
    title_key: &'static str,
    id_prefix: &'static str,
    choices: &'static [&'static str],
}

const THEME_CHOICES: CheckChoices = CheckChoices {
    title_key: "menu.view.theme",
    id_prefix: THEME_ITEM_PREFIX,
    choices: &[
        "system",
        "light",
        "dark",
        "sepia",
        "solarizedLight",
        "solarizedDark",
        "nord",
        "highContrast",
    ],
};

const READING_WIDTH_CHOICES: CheckChoices = CheckChoices {
    title_key: "menu.view.readingWidth",
    id_prefix: READING_WIDTH_ITEM_PREFIX,
    choices: &["narrow", "medium", "wide", "full"],
};

const EDITING_MODE_CHOICES: CheckChoices = CheckChoices {
    title_key: "menu.view.editingMode",
    id_prefix: EDITING_MODE_ITEM_PREFIX,
    choices: &["richText", "source"],
};

const TYPOGRAPHY_CHOICES: CheckChoices = CheckChoices {
    title_key: "menu.view.typography",
    id_prefix: TYPOGRAPHY_ITEM_PREFIX,
    choices: &["github", "book", "academic"],
};

/// Menu item id and label key. The window sends the keys to show next to an item.
type CommandItem = (&'static str, &'static str);

const FILE_OPEN_ITEMS: [CommandItem; 5] = [
    ("newDocument", "menu.file.newDocument"),
    ("openNewWindow", "menu.file.newWindow"),
    ("openDocuments", "menu.file.open"),
    ("openFolder", "menu.file.openFolder"),
    (OPEN_WEB_ADDRESS_ITEM_ID, "menu.file.openWebAddress"),
];

const OPEN_WEB_ADDRESS_ITEM_ID: &str = "showOpenWebAddress";

/// With web documents turned off by the organisation, the File menu offers no way to open one.
fn file_open_items(are_web_documents_turned_off: bool) -> Vec<CommandItem> {
    FILE_OPEN_ITEMS
        .into_iter()
        .filter(|(id, _)| !(are_web_documents_turned_off && *id == OPEN_WEB_ADDRESS_ITEM_ID))
        .collect()
}

const WORKSPACE_ITEMS: [CommandItem; 6] = [
    ("showWorkspaceSwitcher", "workspaces.switch"),
    ("showNewWorkspace", "workspaces.new"),
    ("showRenameWorkspace", "workspaces.rename"),
    ("confirmDeleteWorkspace", "workspaces.delete"),
    ("openWorkspaceFile", "workspaces.openFile"),
    ("exportWorkspace", "workspaces.export"),
];

const FILE_SAVE_ITEMS: [CommandItem; 5] = [
    ("saveDocument", "menu.file.save"),
    ("saveDocumentAs", "menu.file.saveAs"),
    ("saveAllDocuments", "menu.file.saveAll"),
    ("revertDocument", "menu.file.revert"),
    ("reloadActiveDocument", "menu.file.reload"),
];

const EDIT_HISTORY_ITEMS: [CommandItem; 2] =
    [("undo", "menu.edit.undo"), ("redo", "menu.edit.redo")];

const EDIT_SEARCH_ITEMS: [CommandItem; 4] = [
    ("showFind", "menu.edit.find"),
    ("showFolderSearch", "menu.edit.findInFolders"),
    ("showReplace", "menu.edit.replace"),
    ("goToLine", "menu.edit.goToLine"),
];

const COPY_AS_HTML_ITEM: CommandItem = ("copyAsHtml", "menu.edit.copyAsHtml");

const PASTE_PLAIN_TEXT_ITEM: CommandItem = ("pastePlainText", "menu.edit.pastePlainText");

const EDIT_INSERT_ITEMS: [CommandItem; 1] = [("insertEquation", "menu.edit.insertMath")];

const TOGGLE_EDITING_ITEM: CommandItem = ("toggleEditing", "menu.view.toggleEditing");

const TOGGLE_EDITING_MODE_ITEM: CommandItem = ("toggleEditingMode", "menu.view.toggleEditingMode");

const SETTINGS_ITEM: CommandItem = ("showSettings", "menu.file.settings");

const FILE_OTHER_ITEMS: [CommandItem; 4] = [
    ("reopenClosedTab", "tabs.reopenClosed"),
    ("toggleFavourite", "menu.file.toggleFavourite"),
    ("closeActiveTab", "menu.file.closeTab"),
    ("print", "menu.file.print"),
];

const EXPORT_ITEMS: [CommandItem; 2] = [
    ("exportAsHtml", "menu.file.exportAsHtml"),
    ("exportAsPlainText", "menu.file.exportAsPlainText"),
];

const FAVOURITES_FILE_ITEMS: [CommandItem; 2] = [
    ("exportFavourites", "menu.file.exportFavourites"),
    ("importFavourites", "menu.file.importFavourites"),
];

const REOPEN_WITH_ENCODING_PREFIX: &str = "reopenWithEncoding.";
const DETECT_ENCODING_CHOICE: &str = "detect";

/// The encodings offered under File > Reopen with Encoding, as WHATWG labels.
const REOPEN_ENCODINGS: [&str; 19] = [
    "utf-8",
    "utf-16le",
    "utf-16be",
    "windows-1252",
    "iso-8859-15",
    "windows-1250",
    "iso-8859-2",
    "windows-1251",
    "koi8-r",
    "windows-1253",
    "windows-1254",
    "windows-1255",
    "windows-1256",
    "windows-874",
    "shift_jis",
    "euc-jp",
    "gb18030",
    "big5",
    "euc-kr",
];

const PASTE_TABLE_ITEM: CommandItem = ("showPasteTable", "menu.edit.pasteTable");

const COMMAND_PALETTE_ITEM: CommandItem = ("showCommandPalette", "menu.view.commandPalette");

const SOURCE_VIEW_TOGGLE_ITEM: CommandItem = (TOGGLE_SOURCE_VIEW_ITEM_ID, "menu.view.toggleSource");

const HIDDEN_CHARACTERS_TOGGLE_ITEM: CommandItem = (
    TOGGLE_HIDDEN_CHARACTERS_ITEM_ID,
    "promptInjection.hiddenCharacters.toggle",
);

const PROMPT_INJECTION_CHECK_ITEM: CommandItem =
    ("checkForPromptInjection", "promptInjection.command.check");

const PREVIEW_BESIDE_EDITOR_TOGGLE_ITEM: CommandItem = (
    TOGGLE_PREVIEW_BESIDE_EDITOR_ITEM_ID,
    "menu.view.previewBeside",
);

const PANEL_TOGGLE_ITEMS: [CommandItem; 4] = [
    (TOGGLE_SIDEBAR_ITEM_ID, "menu.view.toggleSidebar"),
    (TOGGLE_OUTLINE_ITEM_ID, "menu.view.toggleOutline"),
    (TOGGLE_TOOLBAR_ITEM_ID, "menu.view.toggleToolbar"),
    (TOGGLE_STATUS_BAR_ITEM_ID, "menu.view.toggleStatusBar"),
];

const FULL_SCREEN_ITEM: CommandItem = ("toggleFullScreen", "menu.view.fullScreen");

const CONTROL_WHEEL_ITEM: CommandItem = ("toggleControlWheel", "menu.view.controlWheel");

const EXIT_ITEM: CommandItem = (EXIT_ITEM_ID, "menu.file.exit");

const MAX_MENU_SHORTCUT_CHARACTERS: usize = 40;

const NAVIGATION_ITEMS: [CommandItem; 2] = [
    ("goBack", "menu.view.goBack"),
    ("goForward", "menu.view.goForward"),
];

const ZOOM_ITEMS: [CommandItem; 3] = [
    ("zoomIn", "menu.view.zoomIn"),
    ("zoomOut", "menu.view.zoomOut"),
    ("resetZoom", "menu.view.resetZoom"),
];

const TAB_SWITCH_ITEMS: [CommandItem; 2] = [
    ("nextTab", "menu.window.nextTab"),
    ("previousTab", "menu.window.previousTab"),
];

const TAB_ARRANGE_ITEMS: [CommandItem; 3] = [
    ("moveTabLeft", "menu.window.moveTabLeft"),
    ("moveTabRight", "menu.window.moveTabRight"),
    ("togglePinActiveTab", "menu.window.togglePin"),
];

const TAB_CLOSE_ITEMS: [CommandItem; 3] = [
    ("closeActiveTab", "menu.file.closeTab"),
    ("closeInactiveTabs", "menu.window.closeOthers"),
    ("closeTabsRightOfActive", "menu.window.closeToTheRight"),
];

const HELP_ITEMS: [CommandItem; 2] = [
    ("showKeyboardShortcuts", "menu.help.keyboardShortcuts"),
    ("showAbout", "menu.help.about"),
];

const SAMPLES_TITLE_KEY: &str = "menu.help.samples";

/// Help > Samples ▸ Document Styles; each opens the same sample in one style.
const STYLE_SAMPLES_TITLE_KEY: &str = "menu.help.samples.documentStyles";
const STYLE_SAMPLE_ITEMS: [CommandItem; 3] = [
    ("openStyleSample.github", "menu.view.typography.github"),
    ("openStyleSample.book", "menu.view.typography.book"),
    ("openStyleSample.academic", "menu.view.typography.academic"),
];

/// Help > Samples; each id names the bundled sample the window opens.
const SAMPLE_ITEMS: [CommandItem; 3] = [
    (
        "openSample.markdownBasics",
        "menu.help.samples.markdownBasics",
    ),
    (
        "openSample.extendedSyntax",
        "menu.help.samples.extendedSyntax",
    ),
    ("openSample.math", "menu.help.samples.math"),
];

/// Every item the window may show keys next to.
fn command_items() -> impl Iterator<Item = CommandItem> {
    let groups: [&'static [CommandItem]; 18] = [
        &FILE_OPEN_ITEMS,
        &WORKSPACE_ITEMS,
        &FILE_SAVE_ITEMS,
        &FILE_OTHER_ITEMS,
        &EXPORT_ITEMS,
        &FAVOURITES_FILE_ITEMS,
        &EDIT_HISTORY_ITEMS,
        &EDIT_SEARCH_ITEMS,
        &EDIT_INSERT_ITEMS,
        &PANEL_TOGGLE_ITEMS,
        &NAVIGATION_ITEMS,
        &ZOOM_ITEMS,
        &TAB_SWITCH_ITEMS,
        &TAB_ARRANGE_ITEMS,
        &TAB_CLOSE_ITEMS,
        &HELP_ITEMS,
        &SAMPLE_ITEMS,
        &STYLE_SAMPLE_ITEMS,
    ];
    let single_items = [
        COPY_AS_HTML_ITEM,
        PASTE_PLAIN_TEXT_ITEM,
        PASTE_TABLE_ITEM,
        SETTINGS_ITEM,
        EXIT_ITEM,
        COMMAND_PALETTE_ITEM,
        CONTROL_WHEEL_ITEM,
        TOGGLE_EDITING_ITEM,
        TOGGLE_EDITING_MODE_ITEM,
        PREVIEW_BESIDE_EDITOR_TOGGLE_ITEM,
        SOURCE_VIEW_TOGGLE_ITEM,
        HIDDEN_CHARACTERS_TOGGLE_ITEM,
        PROMPT_INJECTION_CHECK_ITEM,
        FULL_SCREEN_ITEM,
    ];
    groups.into_iter().flatten().copied().chain(single_items)
}

const MAX_TRANSLATED_LABELS: usize = 5_000;
const MAX_TRANSLATED_LABEL_CHARACTERS: usize = 1_000;

/// The parts of the main menu that change after it is built: check marks, Open Recent, labels and
/// the shortcuts the window sent.
pub struct MainMenuParts {
    pub labels: MenuLabels,
    pub view_items: Vec<CheckMenuItem<Wry>>,
    pub recent_files: Submenu<Wry>,
    pub shortcut_texts: HashMap<String, String>,
}

pub struct MainMenu(pub Mutex<MainMenuParts>);

pub fn install_main_menu(app: &App) -> tauri::Result<()> {
    let parts = build_main_menu(app.handle(), MenuLabels::english(), HashMap::new())?;
    app.manage(MainMenu(Mutex::new(parts)));
    Ok(())
}

fn build_main_menu(
    app: &AppHandle,
    labels: MenuLabels,
    shortcut_texts: HashMap<String, String>,
) -> tauri::Result<MainMenuParts> {
    let mut builder = MainMenuBuilder {
        app,
        labels,
        view_items: Vec::new(),
        shortcut_texts,
        are_web_documents_turned_off: !are_outside_addresses_offered(app),
    };
    let recent_files =
        SubmenuBuilder::new(app, builder.labels.label("menu.file.openRecent")).build()?;
    fill_recent_menu(
        app,
        &recent_files,
        &RecentMenuContents::default(),
        &builder.labels,
    )?;
    let menu = Menu::with_items(
        app,
        &[
            &builder.file_menu(&recent_files)?,
            &builder.edit_menu()?,
            &builder.view_menu()?,
            &builder.window_menu()?,
            &builder.help_menu()?,
        ],
    )?;
    app.set_menu(menu)?;
    Ok(MainMenuParts {
        labels: builder.labels,
        view_items: builder.view_items,
        recent_files,
        shortcut_texts: builder.shortcut_texts,
    })
}

/// Builds the menu again in the display language the window chose, from the saved language or
/// the language of Windows. Labels the translation does not have stay in English.
#[tauri::command]
pub fn update_menu_language(
    labels: HashMap<String, String>,
    app: AppHandle,
    menu: State<'_, MainMenu>,
) -> Result<(), DocumentError> {
    if !are_valid_menu_labels(&labels) {
        return Err(DocumentError::InvalidRequest);
    }
    let mut parts = menu.0.lock().map_err(|_| DocumentError::InvalidRequest)?;
    let shortcut_texts = parts.shortcut_texts.clone();
    *parts = build_main_menu(&app, MenuLabels::with_translations(labels), shortcut_texts)
        .map_err(|_| DocumentError::InvalidRequest)?;
    Ok(())
}

/// Shows the keys of each command next to its menu item; an empty text shows none.
#[tauri::command]
pub fn update_menu_shortcuts(
    shortcuts: HashMap<String, String>,
    app: AppHandle,
    menu: State<'_, MainMenu>,
) -> Result<(), DocumentError> {
    if !are_valid_menu_shortcuts(&shortcuts) {
        return Err(DocumentError::InvalidRequest);
    }
    let mut parts = menu.0.lock().map_err(|_| DocumentError::InvalidRequest)?;
    merge_shortcuts(&mut parts.shortcut_texts, shortcuts);
    if let Some(items) = app.menu().and_then(|menu| menu.items().ok()) {
        relabel_command_items(&items, &parts);
    }
    Ok(())
}

fn merge_shortcuts(known: &mut HashMap<String, String>, sent: HashMap<String, String>) {
    known.extend(sent);
}

fn are_valid_menu_shortcuts(shortcuts: &HashMap<String, String>) -> bool {
    shortcuts.iter().all(|(item_id, text)| {
        command_items().any(|(id, _)| id == item_id)
            && text.chars().count() <= MAX_MENU_SHORTCUT_CHARACTERS
            && !text.chars().any(spoils_a_menu_label)
    })
}

/// Characters that would break, hide or reorder what stands beside a menu item.
fn spoils_a_menu_label(character: char) -> bool {
    is_invisible_or_reordering(character) || matches!(character, '\u{2028}' | '\u{2029}')
}

fn relabel_command_items(items: &[MenuItemKind<Wry>], parts: &MainMenuParts) {
    for item in items {
        let label = relabeled_text(item.id().as_ref(), &parts.labels, &parts.shortcut_texts);
        match (item, label) {
            (MenuItemKind::Submenu(submenu), _) => {
                if let Ok(children) = submenu.items() {
                    relabel_command_items(&children, parts);
                }
            }
            (MenuItemKind::MenuItem(item), Some(label)) => {
                let _ = item.set_text(label);
            }
            (MenuItemKind::Check(item), Some(label)) => {
                let _ = item.set_text(label);
            }
            _ => {}
        }
    }
}

/// The text a live menu item gets, or nothing for an item that is not a command (such as an Open Recent entry).
fn relabeled_text(
    item_id: &str,
    labels: &MenuLabels,
    shortcut_texts: &HashMap<String, String>,
) -> Option<String> {
    command_items()
        .find(|(id, _)| *id == item_id)
        .map(|command| item_label(labels, command, shortcut_texts))
}

fn item_label(
    labels: &MenuLabels,
    (id, label_key): CommandItem,
    shortcut_texts: &HashMap<String, String>,
) -> String {
    match shortcut_texts.get(id).filter(|text| !text.is_empty()) {
        Some(shortcut) => labels.label_with_shortcut(label_key, shortcut),
        None => labels.label(label_key),
    }
}

fn are_valid_menu_labels(labels: &HashMap<String, String>) -> bool {
    labels.len() <= MAX_TRANSLATED_LABELS
        && labels.iter().all(|(key, label)| {
            key.len() <= MAX_TRANSLATED_LABEL_CHARACTERS
                && label.chars().count() <= MAX_TRANSLATED_LABEL_CHARACTERS
        })
}

/// Menu commands go to the window focused last; Exit closes every window, each asking about its edits.
pub fn handle_menu_event(app: &AppHandle, event: &MenuEvent) {
    if event.id().as_ref() == EXIT_ITEM_ID {
        let windows = app.state::<Arc<OpenWindows>>();
        save_open_windows(&windows, &app.state::<WorkspaceDatabase>());
        windows.start_exiting();
        for window in app.webview_windows().into_values() {
            let _ = window.close();
        }
        return;
    }
    let _ = app.emit_to(
        target_window_label(app).as_str(),
        MENU_COMMAND_EVENT,
        event.id().as_ref(),
    );
}

#[tauri::command]
pub fn update_view_menu(state: ViewMenuState, menu: State<'_, MainMenu>) {
    let Ok(parts) = menu.0.lock() else {
        return;
    };
    for item in &parts.view_items {
        let _ = item.set_checked(state.is_checked(item.id().as_ref()));
    }
}

struct MainMenuBuilder<'a> {
    app: &'a AppHandle,
    labels: MenuLabels,
    view_items: Vec<CheckMenuItem<Wry>>,
    shortcut_texts: HashMap<String, String>,
    are_web_documents_turned_off: bool,
}

impl MainMenuBuilder<'_> {
    fn file_menu(&self, recent_files: &Submenu<Wry>) -> tauri::Result<Submenu<Wry>> {
        let [reopen_closed, favourite, close_tab, print] =
            FILE_OTHER_ITEMS.map(|item| self.command_item(item));
        let builder = SubmenuBuilder::new(self.app, self.labels.label("menu.file"));
        let builder = self
            .with_items(builder, &file_open_items(self.are_web_documents_turned_off))?
            .item(recent_files)
            .item(&reopen_closed?)
            .item(&self.reopen_with_encoding_menu()?)
            .separator();
        let builder = self.with_items(builder, &WORKSPACE_ITEMS)?.separator();
        let builder = self.with_items(builder, &FILE_SAVE_ITEMS)?.separator();
        let builder = self
            .with_items(builder, &EXPORT_ITEMS)?
            .separator()
            .item(&favourite?);
        self.with_items(builder, &FAVOURITES_FILE_ITEMS)?
            .separator()
            .item(&close_tab?)
            .separator()
            .item(&print?)
            .separator()
            .item(&self.command_item(SETTINGS_ITEM)?)
            .separator()
            .item(&self.command_item(EXIT_ITEM)?)
            .build()
    }

    fn reopen_with_encoding_menu(&self) -> tauri::Result<Submenu<Wry>> {
        let detect = MenuItemBuilder::with_id(
            format!("{REOPEN_WITH_ENCODING_PREFIX}{DETECT_ENCODING_CHOICE}"),
            self.labels.label("encoding.detect"),
        )
        .build(self.app)?;
        let builder = SubmenuBuilder::new(self.app, self.labels.label("encoding.reopen"))
            .item(&detect)
            .separator();
        let encodings = REOPEN_ENCODINGS
            .iter()
            .map(|encoding| {
                MenuItemBuilder::with_id(
                    format!("{REOPEN_WITH_ENCODING_PREFIX}{encoding}"),
                    self.labels.label(&encoding_name_key(encoding)),
                )
                .build(self.app)
            })
            .collect::<tauri::Result<Vec<_>>>()?;
        encodings
            .iter()
            .fold(builder, |builder, item| builder.item(item))
            .build()
    }

    fn edit_menu(&self) -> tauri::Result<Submenu<Wry>> {
        let cut = PredefinedMenuItem::cut(self.app, Some(&self.labels.label("menu.edit.cut")))?;
        let copy = PredefinedMenuItem::copy(self.app, Some(&self.labels.label("menu.edit.copy")))?;
        let paste =
            PredefinedMenuItem::paste(self.app, Some(&self.labels.label("menu.edit.paste")))?;
        let select_all = PredefinedMenuItem::select_all(
            self.app,
            Some(&self.labels.label("menu.edit.selectAll")),
        )?;
        let builder = SubmenuBuilder::new(self.app, self.labels.label("menu.edit"));
        let builder = self
            .with_items(builder, &EDIT_HISTORY_ITEMS)?
            .separator()
            .item(&cut)
            .item(&copy)
            .item(&self.command_item(COPY_AS_HTML_ITEM)?)
            .item(&paste)
            .item(&self.command_item(PASTE_PLAIN_TEXT_ITEM)?)
            .item(&select_all)
            .separator();
        self.with_items(builder, &EDIT_SEARCH_ITEMS)?
            .separator()
            .item(&self.command_item(PASTE_TABLE_ITEM)?)
            .item(&self.insert_menu()?)
            .build()
    }

    fn insert_menu(&self) -> tauri::Result<Submenu<Wry>> {
        let builder = SubmenuBuilder::new(self.app, self.labels.label("menu.edit.insert"));
        self.with_items(builder, &EDIT_INSERT_ITEMS)?.build()
    }

    fn view_menu(&mut self) -> tauri::Result<Submenu<Wry>> {
        let themes = self.check_submenu(&THEME_CHOICES)?;
        let reading_widths = self.check_submenu(&READING_WIDTH_CHOICES)?;
        let typographies = self.check_submenu(&TYPOGRAPHY_CHOICES)?;
        let source_view = self.toggle_item(SOURCE_VIEW_TOGGLE_ITEM)?;
        let panels = PANEL_TOGGLE_ITEMS
            .iter()
            .map(|item| self.toggle_item(*item))
            .collect::<tauri::Result<Vec<_>>>()?;
        let command_palette = self.command_item(COMMAND_PALETTE_ITEM)?;
        let control_wheel = self.command_item(CONTROL_WHEEL_ITEM)?;
        let full_screen = self.command_item(FULL_SCREEN_ITEM)?;
        let prompt_injection_check = self.command_item(PROMPT_INJECTION_CHECK_ITEM)?;
        let hidden_characters = self.toggle_item(HIDDEN_CHARACTERS_TOGGLE_ITEM)?;
        let builder = SubmenuBuilder::new(self.app, self.labels.label("menu.view"))
            .item(&command_palette)
            .item(&control_wheel);
        let builder = self
            .with_editing_items(builder)?
            .separator()
            .item(&themes)
            .item(&reading_widths)
            .item(&typographies)
            .separator();
        let builder = self
            .with_items(builder, &ZOOM_ITEMS)?
            .separator()
            .item(&source_view)
            .item(&hidden_characters)
            .item(&prompt_injection_check)
            .separator();
        panels
            .iter()
            .fold(builder, |builder, item| builder.item(item))
            .separator()
            .item(&full_screen)
            .build()
    }

    fn with_editing_items<'m>(
        &mut self,
        builder: SubmenuBuilder<'m, Wry, AppHandle>,
    ) -> tauri::Result<SubmenuBuilder<'m, Wry, AppHandle>> {
        let toggle_editing = self.command_item(TOGGLE_EDITING_ITEM)?;
        let editing_modes = self.check_submenu(&EDITING_MODE_CHOICES)?;
        let toggle_editing_mode = self.command_item(TOGGLE_EDITING_MODE_ITEM)?;
        let preview_beside_editor = self.toggle_item(PREVIEW_BESIDE_EDITOR_TOGGLE_ITEM)?;
        Ok(builder
            .item(&toggle_editing)
            .item(&editing_modes)
            .item(&toggle_editing_mode)
            .item(&preview_beside_editor))
    }

    fn window_menu(&self) -> tauri::Result<Submenu<Wry>> {
        let builder = SubmenuBuilder::new(self.app, self.labels.label("menu.window"));
        let builder = self.with_items(builder, &NAVIGATION_ITEMS)?.separator();
        let builder = self.with_items(builder, &TAB_SWITCH_ITEMS)?.separator();
        let builder = self.with_items(builder, &TAB_ARRANGE_ITEMS)?.separator();
        self.with_items(builder, &TAB_CLOSE_ITEMS)?.build()
    }

    fn help_menu(&self) -> tauri::Result<Submenu<Wry>> {
        let [shortcuts, about] = HELP_ITEMS.map(|item| self.command_item(item));
        let samples = self.samples_menu()?;
        SubmenuBuilder::new(self.app, self.labels.label("menu.help"))
            .item(&shortcuts?)
            .item(&samples)
            .separator()
            .item(&about?)
            .build()
    }

    fn samples_menu(&self) -> tauri::Result<Submenu<Wry>> {
        let styles = SubmenuBuilder::new(self.app, self.labels.label(STYLE_SAMPLES_TITLE_KEY));
        let styles = self.with_items(styles, &STYLE_SAMPLE_ITEMS)?.build()?;
        let [basics, extended, math] = SAMPLE_ITEMS.map(|item| self.command_item(item));
        SubmenuBuilder::new(self.app, self.labels.label(SAMPLES_TITLE_KEY))
            .item(&basics?)
            .item(&extended?)
            .item(&styles)
            .item(&math?)
            .build()
    }

    fn with_items<'m>(
        &self,
        builder: SubmenuBuilder<'m, Wry, AppHandle>,
        items: &[CommandItem],
    ) -> tauri::Result<SubmenuBuilder<'m, Wry, AppHandle>> {
        let menu_items = self.command_items(items)?;
        Ok(menu_items
            .iter()
            .fold(builder, |builder, item| builder.item(item)))
    }

    fn command_items(&self, items: &[CommandItem]) -> tauri::Result<Vec<MenuItem<Wry>>> {
        items.iter().map(|item| self.command_item(*item)).collect()
    }

    fn toggle_item(&mut self, item: CommandItem) -> tauri::Result<CheckMenuItem<Wry>> {
        let item = CheckMenuItemBuilder::with_id(item.0, self.label_of(item))
            .checked(true)
            .build(self.app)?;
        self.view_items.push(item.clone());
        Ok(item)
    }

    fn check_submenu(&mut self, choices: &CheckChoices) -> tauri::Result<Submenu<Wry>> {
        let mut submenu = SubmenuBuilder::new(self.app, self.labels.label(choices.title_key));
        for choice in choices.choices {
            let label = self
                .labels
                .label(&format!("{}.{choice}", choices.title_key));
            let item =
                CheckMenuItemBuilder::with_id(format!("{}{choice}", choices.id_prefix), label)
                    .build(self.app)?;
            submenu = submenu.item(&item);
            self.view_items.push(item);
        }
        submenu.build()
    }

    fn command_item(&self, item: CommandItem) -> tauri::Result<MenuItem<Wry>> {
        MenuItemBuilder::with_id(item.0, self.label_of(item)).build(self.app)
    }

    fn label_of(&self, item: CommandItem) -> String {
        item_label(&self.labels, item, &self.shortcut_texts)
    }
}

fn encoding_name_key(encoding: &str) -> String {
    let compact: String = encoding
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect();
    format!("encoding.name.{compact}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_reopen_encoding_is_known_and_named_in_the_catalog() {
        let labels = MenuLabels::english();

        for encoding in REOPEN_ENCODINGS {
            assert!(
                crate::documents::encoding_for_label(encoding).is_some(),
                "{encoding}"
            );
            assert!(labels.has(&encoding_name_key(encoding)), "{encoding}");
        }
    }

    #[test]
    fn policy_on_leaves_open_web_address_out_of_the_file_menu() {
        let ids = |items: Vec<CommandItem>| items.into_iter().map(|(id, _)| id).collect::<Vec<_>>();

        assert!(ids(file_open_items(false)).contains(&OPEN_WEB_ADDRESS_ITEM_ID));
        assert_eq!(
            ids(file_open_items(true)),
            [
                "newDocument",
                "openNewWindow",
                "openDocuments",
                "openFolder"
            ]
        );
    }

    #[test]
    fn every_command_item_can_be_shown_in_another_language() {
        for (_, label_key) in command_items() {
            let translations = HashMap::from([(label_key.to_owned(), "Translated".to_owned())]);

            let labels = MenuLabels::with_translations(translations);

            assert_eq!(labels.label(label_key), "Translated", "{label_key}");
        }
    }

    #[test]
    fn every_command_item_has_a_label_in_the_catalog() {
        let labels = MenuLabels::english();
        for (_, label_key) in command_items() {
            assert!(labels.has(label_key), "{label_key}");
        }
    }

    #[test]
    fn each_sample_item_opens_the_sample_it_is_named_after() {
        assert!(MenuLabels::english().has(SAMPLES_TITLE_KEY));
        assert!(MenuLabels::english().has(STYLE_SAMPLES_TITLE_KEY));
        for (id, label_key) in STYLE_SAMPLE_ITEMS {
            let style = id.strip_prefix("openStyleSample.").unwrap();
            assert_eq!(label_key, format!("menu.view.typography.{style}"));
        }
        for (id, label_key) in SAMPLE_ITEMS {
            let sample = id.strip_prefix("openSample.").unwrap();
            assert_eq!(label_key, format!("menu.help.samples.{sample}"));
        }
    }

    #[test]
    fn accepts_a_translated_catalog_but_not_an_oversized_one() {
        let catalog = HashMap::from([("menu.file".to_owned(), "Fichier".to_owned())]);
        let overlong = HashMap::from([(
            "menu.file".to_owned(),
            "x".repeat(MAX_TRANSLATED_LABEL_CHARACTERS + 1),
        )]);
        let too_many: HashMap<String, String> = (0..=MAX_TRANSLATED_LABELS)
            .map(|index| (format!("key.{index}"), "label".to_owned()))
            .collect();

        assert!(are_valid_menu_labels(&catalog));
        assert!(!are_valid_menu_labels(&overlong));
        assert!(!are_valid_menu_labels(&too_many));
    }

    fn texts_from_the_window() -> HashMap<String, String> {
        serde_json::from_str(include_str!(
            "../../../../../tests/fixtures/menu-shortcuts.json"
        ))
        .unwrap()
    }

    #[test]
    fn the_view_menu_has_control_wheel_with_ctrl_shift_space() {
        assert!(command_items().any(|item| item == CONTROL_WHEEL_ITEM));
        assert_eq!(
            texts_from_the_window()[CONTROL_WHEEL_ITEM.0],
            "Ctrl+Shift+Space"
        );
    }

    fn shortcut_text(item_id: &str, text: &str) -> HashMap<String, String> {
        HashMap::from([(item_id.to_owned(), text.to_owned())])
    }

    #[test]
    fn accepts_keys_only_for_known_command_items() {
        assert!(are_valid_menu_shortcuts(&shortcut_text(
            "saveDocument",
            "Ctrl+J"
        )));
        for unknown in ["", "saveEverything", "theme.dark", "openRecent.0"] {
            assert!(
                !are_valid_menu_shortcuts(&shortcut_text(unknown, "Ctrl+J")),
                "{unknown}"
            );
        }
    }

    #[test]
    fn rejects_oversized_shortcut_texts_and_control_characters() {
        let longest = "é".repeat(MAX_MENU_SHORTCUT_CHARACTERS);
        let overlong = "x".repeat(MAX_MENU_SHORTCUT_CHARACTERS + 1);

        assert!(are_valid_menu_shortcuts(&shortcut_text("print", &longest)));
        for refused in [overlong.as_str(), "Ctrl\tP", "Ctrl+P\n", "Ctrl+\0"] {
            assert!(
                !are_valid_menu_shortcuts(&shortcut_text("print", refused)),
                "{refused:?}"
            );
        }
        for spoiling in ['\u{202e}', '\u{200b}', '\u{2028}'] {
            let texts = HashMap::from([("exit".to_owned(), format!("Alt{spoiling}F4"))]);
            assert!(!are_valid_menu_shortcuts(&texts), "{spoiling:?}");
        }
    }

    #[test]
    fn shows_no_keys_before_the_window_sends_them_or_after_they_are_removed() {
        let labels = MenuLabels::english();

        for texts in [HashMap::new(), shortcut_text("print", "")] {
            assert_eq!(
                item_label(&labels, ("print", "menu.file.print"), &texts),
                labels.label("menu.file.print")
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn every_menu_item_with_a_shortcut_shows_the_window_text_after_a_tab() {
        let labels = MenuLabels::english();
        let sent = texts_from_the_window();

        assert!(are_valid_menu_shortcuts(&sent));
        for (item_id, text) in &sent {
            let item = command_items()
                .find(|(id, _)| id == item_id)
                .unwrap_or_else(|| panic!("{item_id} is not a menu item"));
            assert_eq!(
                item_label(&labels, item, &sent),
                format!("{}\t{text}", labels.label(item.1))
            );
        }
    }

    #[test]
    fn every_menu_choice_has_a_label_in_the_catalog() {
        let labels = MenuLabels::english();

        for choices in [
            THEME_CHOICES,
            READING_WIDTH_CHOICES,
            TYPOGRAPHY_CHOICES,
            EDITING_MODE_CHOICES,
        ] {
            for choice in choices.choices {
                let key = format!("{}.{choice}", choices.title_key);
                assert!(labels.has(&key), "{key}");
            }
        }
    }

    #[cfg(windows)]
    #[test]
    fn relabels_every_item_the_window_sent_a_shortcut_for() {
        let labels = MenuLabels::english();
        let sent = texts_from_the_window();

        for (item_id, text) in &sent {
            let label_key = command_items().find(|(id, _)| id == item_id).unwrap().1;
            assert_eq!(
                relabeled_text(item_id, &labels, &sent),
                Some(format!("{}\t{text}", labels.label(label_key))),
                "{item_id}"
            );
        }
    }

    #[test]
    fn relabels_an_item_without_a_shortcut_to_its_plain_label() {
        let labels = MenuLabels::english();

        assert_eq!(
            relabeled_text("saveDocument", &labels, &shortcut_text("print", "Ctrl+P")),
            Some(labels.label("menu.file.save"))
        );
    }

    #[cfg(windows)]
    #[test]
    fn doubles_an_ampersand_in_the_shortcut_text_of_an_item() {
        let texts = shortcut_text("print", "Ctrl+Shift+&");

        assert_eq!(
            relabeled_text("print", &MenuLabels::english(), &texts),
            Some("Print…\tCtrl+Shift+&&".to_owned())
        );
    }

    #[test]
    fn ignores_an_item_that_is_not_a_command() {
        let texts = shortcut_text("openRecent.0", "Ctrl+9");

        for unknown in ["openRecent.0", "invented", ""] {
            assert_eq!(
                relabeled_text(unknown, &MenuLabels::english(), &texts),
                None,
                "{unknown}"
            );
        }
    }

    #[test]
    fn a_later_shortcut_message_replaces_the_text_of_the_same_item_and_keeps_the_others() {
        let mut known = HashMap::from([
            ("print".to_owned(), "Ctrl+P".to_owned()),
            ("exit".to_owned(), "Alt+F4".to_owned()),
        ]);

        merge_shortcuts(&mut known, shortcut_text("print", "Ctrl+Alt+P"));

        assert_eq!(known["print"], "Ctrl+Alt+P");
        assert_eq!(known["exit"], "Alt+F4");
    }
}
