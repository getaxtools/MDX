mod menu_labels;
pub mod recent_files_menu;
mod view_menu_state;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::menu::{
    CheckMenuItem, CheckMenuItemBuilder, Menu, MenuEvent, MenuItem, MenuItemBuilder,
    PredefinedMenuItem, Submenu, SubmenuBuilder,
};

use tauri::{App, AppHandle, Emitter, Manager, State, Wry};

pub use menu_labels::MenuLabels;
pub use view_menu_state::ViewMenuState;

use crate::app_windows::{OpenWindows, save_open_windows, target_window_label};
use crate::documents::DocumentError;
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

/// Menu item id, label key and the shortcut shown next to it.
type CommandItem = (&'static str, &'static str, Option<&'static str>);

const FILE_OPEN_ITEMS: [CommandItem; 4] = [
    ("newDocument", "menu.file.newDocument", Some("Ctrl+N")),
    ("openNewWindow", "menu.file.newWindow", Some("Ctrl+Shift+N")),
    ("openDocuments", "menu.file.open", Some("Ctrl+O")),
    ("openFolder", "menu.file.openFolder", None),
];

const WORKSPACE_ITEMS: [CommandItem; 6] = [
    (
        "showWorkspaceSwitcher",
        "workspaces.switch",
        Some("Ctrl+Alt+W"),
    ),
    ("showNewWorkspace", "workspaces.new", None),
    ("showRenameWorkspace", "workspaces.rename", None),
    ("confirmDeleteWorkspace", "workspaces.delete", None),
    ("openWorkspaceFile", "workspaces.openFile", None),
    ("exportWorkspace", "workspaces.export", None),
];

const FILE_SAVE_ITEMS: [CommandItem; 5] = [
    ("saveDocument", "menu.file.save", Some("Ctrl+S")),
    ("saveDocumentAs", "menu.file.saveAs", Some("Ctrl+Shift+S")),
    ("saveAllDocuments", "menu.file.saveAll", Some("Ctrl+Alt+S")),
    ("revertDocument", "menu.file.revert", None),
    ("reloadActiveDocument", "menu.file.reload", Some("F5")),
];

const EDIT_HISTORY_ITEMS: [CommandItem; 2] = [
    ("undo", "menu.edit.undo", Some("Ctrl+Z")),
    ("redo", "menu.edit.redo", Some("Ctrl+Y")),
];

const EDIT_SEARCH_ITEMS: [CommandItem; 4] = [
    ("showFind", "menu.edit.find", Some("Ctrl+F")),
    (
        "showFolderSearch",
        "menu.edit.findInFolders",
        Some("Ctrl+Shift+F"),
    ),
    ("showReplace", "menu.edit.replace", Some("Ctrl+H")),
    ("goToLine", "menu.edit.goToLine", Some("Ctrl+G")),
];

const COPY_AS_HTML_ITEM: CommandItem = ("copyAsHtml", "menu.edit.copyAsHtml", None);

const PASTE_PLAIN_TEXT_ITEM: CommandItem = (
    "pastePlainText",
    "menu.edit.pastePlainText",
    Some("Ctrl+Shift+V"),
);

const EDIT_INSERT_ITEMS: [CommandItem; 1] = [("insertEquation", "menu.edit.insertMath", None)];

const TOGGLE_EDITING_ITEM: CommandItem =
    ("toggleEditing", "menu.view.toggleEditing", Some("Ctrl+E"));

const TOGGLE_EDITING_MODE_ITEM: CommandItem = (
    "toggleEditingMode",
    "menu.view.toggleEditingMode",
    Some("Ctrl+/"),
);

const SETTINGS_ITEM: CommandItem = ("showSettings", "menu.file.settings", Some("Ctrl+,"));

const FILE_OTHER_ITEMS: [CommandItem; 4] = [
    ("reopenClosedTab", "tabs.reopenClosed", Some("Ctrl+Shift+T")),
    (
        "toggleFavourite",
        "menu.file.toggleFavourite",
        Some("Ctrl+D"),
    ),
    ("closeActiveTab", "menu.file.closeTab", Some("Ctrl+W")),
    ("print", "menu.file.print", Some("Ctrl+P")),
];

const EXPORT_ITEMS: [CommandItem; 2] = [
    ("exportAsHtml", "menu.file.exportAsHtml", None),
    ("exportAsPlainText", "menu.file.exportAsPlainText", None),
];

const FAVOURITES_FILE_ITEMS: [CommandItem; 2] = [
    ("exportFavourites", "menu.file.exportFavourites", None),
    ("importFavourites", "menu.file.importFavourites", None),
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

const PASTE_TABLE_ITEM: CommandItem =
    ("showPasteTable", "menu.edit.pasteTable", Some("Ctrl+Alt+V"));

const COMMAND_PALETTE_ITEM: CommandItem = (
    "showCommandPalette",
    "menu.view.commandPalette",
    Some("Ctrl+Shift+P"),
);

const SOURCE_VIEW_TOGGLE_ITEM: CommandItem = (
    TOGGLE_SOURCE_VIEW_ITEM_ID,
    "menu.view.toggleSource",
    Some("Ctrl+U"),
);

const HIDDEN_CHARACTERS_TOGGLE_ITEM: CommandItem = (
    TOGGLE_HIDDEN_CHARACTERS_ITEM_ID,
    "promptInjection.hiddenCharacters.toggle",
    None,
);

const PROMPT_INJECTION_CHECK_ITEM: CommandItem = (
    "checkForPromptInjection",
    "promptInjection.command.check",
    None,
);

const PREVIEW_BESIDE_EDITOR_TOGGLE_ITEM: CommandItem = (
    TOGGLE_PREVIEW_BESIDE_EDITOR_ITEM_ID,
    "menu.view.previewBeside",
    Some("Ctrl+\\"),
);

const PANEL_TOGGLE_ITEMS: [CommandItem; 4] = [
    (
        TOGGLE_SIDEBAR_ITEM_ID,
        "menu.view.toggleSidebar",
        Some("Ctrl+Shift+E"),
    ),
    (
        TOGGLE_OUTLINE_ITEM_ID,
        "menu.view.toggleOutline",
        Some("Ctrl+Shift+O"),
    ),
    (
        TOGGLE_TOOLBAR_ITEM_ID,
        "menu.view.toggleToolbar",
        Some("Ctrl+F1"),
    ),
    (TOGGLE_STATUS_BAR_ITEM_ID, "menu.view.toggleStatusBar", None),
];

const FULL_SCREEN_ITEM: CommandItem = ("toggleFullScreen", "menu.view.fullScreen", Some("F11"));

const CONTROL_WHEEL_ITEM: CommandItem = (
    "toggleControlWheel",
    "menu.view.controlWheel",
    Some("Ctrl+Shift+Space"),
);

/// Items whose shortcut the user can change, so the window sends the keys to show.
const REBINDABLE_ITEMS: [CommandItem; 1] = [CONTROL_WHEEL_ITEM];
const MAX_MENU_SHORTCUT_CHARACTERS: usize = 40;

const NAVIGATION_ITEMS: [CommandItem; 2] = [
    ("goBack", "menu.view.goBack", Some("Alt+Left")),
    ("goForward", "menu.view.goForward", Some("Alt+Right")),
];

const ZOOM_ITEMS: [CommandItem; 3] = [
    ("zoomIn", "menu.view.zoomIn", Some("Ctrl++")),
    ("zoomOut", "menu.view.zoomOut", Some("Ctrl+-")),
    ("resetZoom", "menu.view.resetZoom", Some("Ctrl+0")),
];

const TAB_SWITCH_ITEMS: [CommandItem; 2] = [
    ("nextTab", "menu.window.nextTab", Some("Ctrl+Tab")),
    (
        "previousTab",
        "menu.window.previousTab",
        Some("Ctrl+Shift+Tab"),
    ),
];

const TAB_ARRANGE_ITEMS: [CommandItem; 3] = [
    (
        "moveTabLeft",
        "menu.window.moveTabLeft",
        Some("Ctrl+Shift+PgUp"),
    ),
    (
        "moveTabRight",
        "menu.window.moveTabRight",
        Some("Ctrl+Shift+PgDn"),
    ),
    ("togglePinActiveTab", "menu.window.togglePin", None),
];

const TAB_CLOSE_ITEMS: [CommandItem; 3] = [
    ("closeActiveTab", "menu.file.closeTab", Some("Ctrl+W")),
    ("closeInactiveTabs", "menu.window.closeOthers", None),
    (
        "closeTabsRightOfActive",
        "menu.window.closeToTheRight",
        None,
    ),
];

const HELP_ITEMS: [CommandItem; 2] = [
    (
        "showKeyboardShortcuts",
        "menu.help.keyboardShortcuts",
        Some("F1"),
    ),
    ("showAbout", "menu.help.about", None),
];

const SAMPLES_TITLE_KEY: &str = "menu.help.samples";

/// Help > Samples ▸ Document Styles; each opens the same sample in one style.
const STYLE_SAMPLES_TITLE_KEY: &str = "menu.help.samples.documentStyles";
const STYLE_SAMPLE_ITEMS: [CommandItem; 3] = [
    (
        "openStyleSample.github",
        "menu.view.typography.github",
        None,
    ),
    ("openStyleSample.book", "menu.view.typography.book", None),
    (
        "openStyleSample.academic",
        "menu.view.typography.academic",
        None,
    ),
];

/// Help > Samples; each id names the bundled sample the window opens.
const SAMPLE_ITEMS: [CommandItem; 3] = [
    (
        "openSample.markdownBasics",
        "menu.help.samples.markdownBasics",
        None,
    ),
    (
        "openSample.extendedSyntax",
        "menu.help.samples.extendedSyntax",
        None,
    ),
    ("openSample.math", "menu.help.samples.math", None),
];

const MAX_TRANSLATED_LABELS: usize = 5_000;
const MAX_TRANSLATED_LABEL_CHARACTERS: usize = 1_000;

/// The parts of the main menu that change after it is built: check marks, Open Recent, labels and
/// the shortcuts the user changed.
pub struct MainMenuParts {
    pub labels: MenuLabels,
    pub view_items: Vec<CheckMenuItem<Wry>>,
    pub recent_files: Submenu<Wry>,
    pub rebindable_items: Vec<MenuItem<Wry>>,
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
        rebindable_items: Vec::new(),
        shortcut_texts,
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
        rebindable_items: builder.rebindable_items,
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

/// Shows the keys the user gave a command next to its menu item; an empty text shows none.
#[tauri::command]
pub fn update_menu_shortcuts(
    shortcuts: HashMap<String, String>,
    menu: State<'_, MainMenu>,
) -> Result<(), DocumentError> {
    if !are_valid_menu_shortcuts(&shortcuts) {
        return Err(DocumentError::InvalidRequest);
    }
    let mut parts = menu.0.lock().map_err(|_| DocumentError::InvalidRequest)?;
    parts.shortcut_texts.extend(shortcuts);
    for item in &parts.rebindable_items {
        let Some((id, label_key, default)) = REBINDABLE_ITEMS
            .iter()
            .find(|(id, _, _)| *id == item.id().as_ref())
        else {
            continue;
        };
        let shortcut = shown_shortcut(id, *default, &parts.shortcut_texts);
        let _ = item.set_text(label_for(&parts.labels, label_key, shortcut));
    }
    Ok(())
}

fn are_valid_menu_shortcuts(shortcuts: &HashMap<String, String>) -> bool {
    shortcuts.iter().all(|(item_id, text)| {
        REBINDABLE_ITEMS.iter().any(|(id, _, _)| id == item_id)
            && text.chars().count() <= MAX_MENU_SHORTCUT_CHARACTERS
    })
}

fn shown_shortcut<'a>(
    item_id: &str,
    default: Option<&'a str>,
    shortcut_texts: &'a HashMap<String, String>,
) -> Option<&'a str> {
    match shortcut_texts.get(item_id) {
        Some(text) if text.is_empty() => None,
        Some(text) => Some(text),
        None => default,
    }
}

fn label_for(labels: &MenuLabels, label_key: &str, shortcut: Option<&str>) -> String {
    match shortcut {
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
    rebindable_items: Vec<MenuItem<Wry>>,
    shortcut_texts: HashMap<String, String>,
}

impl MainMenuBuilder<'_> {
    fn file_menu(&self, recent_files: &Submenu<Wry>) -> tauri::Result<Submenu<Wry>> {
        let [reopen_closed, favourite, close_tab, print] =
            FILE_OTHER_ITEMS.map(|item| self.command_item(item));
        let builder = SubmenuBuilder::new(self.app, self.labels.label("menu.file"));
        let builder = self
            .with_items(builder, &FILE_OPEN_ITEMS)?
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
            .item(&self.command_item((EXIT_ITEM_ID, "menu.file.exit", Some("Alt+F4")))?)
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
        let control_wheel = self.rebindable_item(CONTROL_WHEEL_ITEM)?;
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

    fn toggle_item(
        &mut self,
        (id, label_key, shortcut): CommandItem,
    ) -> tauri::Result<CheckMenuItem<Wry>> {
        let item = CheckMenuItemBuilder::with_id(id, self.label_for(label_key, shortcut))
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

    fn command_item(&self, (id, label_key, shortcut): CommandItem) -> tauri::Result<MenuItem<Wry>> {
        MenuItemBuilder::with_id(id, self.label_for(label_key, shortcut)).build(self.app)
    }

    fn rebindable_item(
        &mut self,
        (id, label_key, default): CommandItem,
    ) -> tauri::Result<MenuItem<Wry>> {
        let shortcut = shown_shortcut(id, default, &self.shortcut_texts);
        let item = MenuItemBuilder::with_id(id, label_for(&self.labels, label_key, shortcut))
            .build(self.app)?;
        self.rebindable_items.push(item.clone());
        Ok(item)
    }

    fn label_for(&self, label_key: &str, shortcut: Option<&str>) -> String {
        label_for(&self.labels, label_key, shortcut)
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
    fn every_command_item_has_a_label_in_the_catalog() {
        let labels = MenuLabels::english();
        let items = FILE_OPEN_ITEMS
            .iter()
            .chain(&FILE_SAVE_ITEMS)
            .chain(&FILE_OTHER_ITEMS)
            .chain(&FAVOURITES_FILE_ITEMS)
            .chain(&WORKSPACE_ITEMS)
            .chain(&EDIT_HISTORY_ITEMS)
            .chain(&EDIT_SEARCH_ITEMS)
            .chain(&EDIT_INSERT_ITEMS)
            .chain(&[
                PASTE_TABLE_ITEM,
                PASTE_PLAIN_TEXT_ITEM,
                COPY_AS_HTML_ITEM,
                SETTINGS_ITEM,
                TOGGLE_EDITING_ITEM,
                COMMAND_PALETTE_ITEM,
                FULL_SCREEN_ITEM,
                CONTROL_WHEEL_ITEM,
                PROMPT_INJECTION_CHECK_ITEM,
                HIDDEN_CHARACTERS_TOGGLE_ITEM,
            ])
            .chain(&EXPORT_ITEMS)
            .chain(&NAVIGATION_ITEMS)
            .chain(&ZOOM_ITEMS)
            .chain(&TAB_SWITCH_ITEMS)
            .chain(&TAB_ARRANGE_ITEMS)
            .chain(&TAB_CLOSE_ITEMS)
            .chain(&HELP_ITEMS)
            .chain(&SAMPLE_ITEMS)
            .chain(&STYLE_SAMPLE_ITEMS);

        for (_, label_key, _) in items {
            assert!(labels.has(label_key), "{label_key}");
        }
    }

    #[test]
    fn each_sample_item_opens_the_sample_it_is_named_after() {
        assert!(MenuLabels::english().has(SAMPLES_TITLE_KEY));
        assert!(MenuLabels::english().has(STYLE_SAMPLES_TITLE_KEY));
        for (id, label_key, _) in STYLE_SAMPLE_ITEMS {
            let style = id.strip_prefix("openStyleSample.").unwrap();
            assert_eq!(label_key, format!("menu.view.typography.{style}"));
        }
        for (id, label_key, shortcut) in SAMPLE_ITEMS {
            let sample = id.strip_prefix("openSample.").unwrap();
            assert_eq!(label_key, format!("menu.help.samples.{sample}"));
            assert_eq!(shortcut, None);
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

    #[test]
    fn the_view_menu_has_control_wheel_with_ctrl_shift_space() {
        assert_eq!(
            CONTROL_WHEEL_ITEM,
            (
                "toggleControlWheel",
                "menu.view.controlWheel",
                Some("Ctrl+Shift+Space")
            )
        );
        assert!(REBINDABLE_ITEMS.contains(&CONTROL_WHEEL_ITEM));
    }

    #[test]
    fn rejects_unknown_item_ids_and_long_shortcut_texts() {
        let changed = HashMap::from([("toggleControlWheel".to_owned(), "Ctrl+Shift+J".to_owned())]);
        let unknown = HashMap::from([("saveDocument".to_owned(), "Ctrl+J".to_owned())]);
        let overlong = HashMap::from([(
            "toggleControlWheel".to_owned(),
            "x".repeat(MAX_MENU_SHORTCUT_CHARACTERS + 1),
        )]);

        assert!(are_valid_menu_shortcuts(&changed));
        assert!(!are_valid_menu_shortcuts(&unknown));
        assert!(!are_valid_menu_shortcuts(&overlong));
    }

    #[test]
    fn shows_a_changed_or_removed_shortcut_and_otherwise_the_default() {
        let changed = HashMap::from([("toggleControlWheel".to_owned(), "Ctrl+Shift+J".to_owned())]);
        let removed = HashMap::from([("toggleControlWheel".to_owned(), String::new())]);
        let default = Some("Ctrl+Shift+Space");

        assert_eq!(
            shown_shortcut("toggleControlWheel", default, &changed),
            Some("Ctrl+Shift+J")
        );
        assert_eq!(
            shown_shortcut("toggleControlWheel", default, &removed),
            None
        );
        assert_eq!(
            shown_shortcut("toggleControlWheel", default, &HashMap::new()),
            default
        );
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
}
