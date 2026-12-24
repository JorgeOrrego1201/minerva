use std::collections::HashMap;
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};

use base64::Engine;
use serde_json::Value;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::db::models::{ExportResult, Note};

// ==================== INTERMEDIATE DOCUMENT AST ====================

#[derive(Debug, Clone, Default)]
pub struct ExportDoc {
    pub title: String,
    pub blocks: Vec<Block>,
}

#[derive(Debug, Clone, Default)]
pub struct ParaStyle {
    pub align: Option<String>,
    pub line_height: Option<String>,
    pub space_before: Option<u32>, // in pt
    pub space_after: Option<u32>,  // in pt
}

#[derive(Debug, Clone, Default)]
pub struct TextMarks {
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    pub code: bool,
    pub superscript: bool,
    pub subscript: bool,
    pub color: Option<String>,
    pub highlight: Option<String>,
    pub font_family: Option<String>,
    pub font_size_px: Option<f32>,
    pub link: Option<String>,
}

#[derive(Debug, Clone)]
pub enum Inline {
    Text { text: String, marks: TextMarks },
    HardBreak,
}

#[derive(Debug, Clone)]
pub struct ListItem {
    pub checked: Option<bool>,
    pub blocks: Vec<Block>,
}

#[derive(Debug, Clone)]
pub struct TableCellData {
    pub is_header: bool,
    pub blocks: Vec<Block>,
    pub background: Option<String>,
    pub colspan: u32,
}

#[derive(Debug, Clone)]
pub enum Block {
    Heading {
        level: u8,
        inlines: Vec<Inline>,
        style: ParaStyle,
    },
    Paragraph {
        inlines: Vec<Inline>,
        style: ParaStyle,
    },
    BulletList(Vec<ListItem>),
    OrderedList(Vec<ListItem>),
    TaskList(Vec<ListItem>),
    Blockquote(Vec<Block>),
    Callout {
        variant: String,
        blocks: Vec<Block>,
    },
    Toggle {
        summary: String,
        blocks: Vec<Block>,
    },
    CodeBlock {
        language: Option<String>,
        code: String,
    },
    HorizontalRule,
    PageBreak,
    Table {
        rows: Vec<Vec<TableCellData>>,
    },
    Image {
        src: String,
        alt: String,
        width_px: Option<u32>,
        align: Option<String>,
        caption: Option<String>,
    },
}

// ==================== FILENAME & PATH HELPERS ====================

pub fn sanitize_filename(title: &str) -> String {
    let trimmed = title.trim();
    let base = if trimmed.is_empty() { "Nota" } else { trimmed };
    let mut out = String::with_capacity(base.len());
    for ch in base.chars() {
        let invalid = matches!(ch, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            || ch.is_control();
        if invalid {
            out.push('_');
        } else {
            out.push(ch);
        }
    }
    let collapsed = out.trim().trim_matches('.').trim().to_string();
    let safe = if collapsed.is_empty() {
        "Nota".to_string()
    } else {
        collapsed
    };
    safe.chars().take(90).collect()
}

pub fn resolve_unique_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let ext_clean = ext.trim_start_matches('.');
    let first = dir.join(format!("{stem}.{ext_clean}"));
    if !first.exists() {
        return first;
    }
    for idx in 2..10_000 {
        let candidate = dir.join(format!("{stem}-{idx}.{ext_clean}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(format!(
        "{stem}-{}.{ext_clean}",
        uuid::Uuid::new_v4().simple()
    ))
}

// ==================== PROSEMIRROR JSON PARSER ====================

pub fn doc_from_prosemirror_json(title: &str, json: &Value) -> ExportDoc {
    let blocks = json
        .get("content")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().flat_map(parse_pm_block).collect())
        .unwrap_or_default();
    ExportDoc {
        title: title.trim().to_string(),
        blocks,
    }
}

fn parse_pm_style(node: &Value) -> ParaStyle {
    let attrs = node.get("attrs");
    ParaStyle {
        align: attrs
            .and_then(|a| a.get("textAlign"))
            .and_then(|v| v.as_str())
            .map(str::to_string),
        line_height: attrs
            .and_then(|a| a.get("lineHeight"))
            .and_then(|v| v.as_str())
            .map(str::to_string),
        space_before: attrs
            .and_then(|a| a.get("spaceBefore"))
            .and_then(parse_u32_attr),
        space_after: attrs
            .and_then(|a| a.get("spaceAfter"))
            .and_then(parse_u32_attr),
    }
}

fn parse_u32_attr(v: &Value) -> Option<u32> {
    if let Some(n) = v.as_u64() {
        return Some(n as u32);
    }
    if let Some(s) = v.as_str() {
        let digits: String = s.chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect();
        return digits.parse::<f32>().ok().map(|f| f.round() as u32);
    }
    None
}

fn parse_pm_block(node: &Value) -> Vec<Block> {
    let node_type = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
    match node_type {
        "heading" => {
            let level = node
                .get("attrs")
                .and_then(|a| a.get("level"))
                .and_then(|v| v.as_u64())
                .unwrap_or(1)
                .clamp(1, 6) as u8;
            let inlines = parse_pm_inlines(node);
            vec![Block::Heading {
                level,
                inlines,
                style: parse_pm_style(node),
            }]
        }
        "paragraph" => {
            let mut out = Vec::new();
            let mut cur_inlines = Vec::new();
            if let Some(children) = node.get("content").and_then(|v| v.as_array()) {
                for ch in children {
                    if ch.get("type").and_then(|v| v.as_str()) == Some("image") {
                        if !cur_inlines.is_empty() {
                            out.push(Block::Paragraph {
                                inlines: std::mem::take(&mut cur_inlines),
                                style: parse_pm_style(node),
                            });
                        }
                        out.extend(parse_pm_block(ch));
                    } else {
                        cur_inlines.extend(parse_pm_inline(ch));
                    }
                }
            }
            if !cur_inlines.is_empty() || out.is_empty() {
                out.push(Block::Paragraph {
                    inlines: cur_inlines,
                    style: parse_pm_style(node),
                });
            }
            out
        }
        "bulletList" => {
            let items = parse_pm_list_items(node, false);
            vec![Block::BulletList(items)]
        }
        "orderedList" => {
            let items = parse_pm_list_items(node, false);
            vec![Block::OrderedList(items)]
        }
        "taskList" => {
            let items = parse_pm_list_items(node, true);
            vec![Block::TaskList(items)]
        }
        "blockquote" => {
            let blocks = node
                .get("content")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().flat_map(parse_pm_block).collect())
                .unwrap_or_default();
            vec![Block::Blockquote(blocks)]
        }
        "callout" => {
            let variant = node
                .get("attrs")
                .and_then(|a| a.get("variant"))
                .and_then(|v| v.as_str())
                .unwrap_or("info")
                .to_string();
            let blocks = node
                .get("content")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().flat_map(parse_pm_block).collect())
                .unwrap_or_default();
            vec![Block::Callout { variant, blocks }]
        }
        "toggleBlock" => {
            let summary = node
                .get("attrs")
                .and_then(|a| a.get("summary"))
                .and_then(|v| v.as_str())
                .unwrap_or("Sección desplegable")
                .to_string();
            let blocks = node
                .get("content")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().flat_map(parse_pm_block).collect())
                .unwrap_or_default();
            vec![Block::Toggle { summary, blocks }]
        }
        "pageBreak" => vec![Block::PageBreak],
        "tocBlock" => vec![],
        "codeBlock" => {
            let language = node
                .get("attrs")
                .and_then(|a| a.get("language"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let mut code = String::new();
            if let Some(children) = node.get("content").and_then(|v| v.as_array()) {
                for ch in children {
                    if let Some(t) = ch.get("text").and_then(|v| v.as_str()) {
                        code.push_str(t);
                    }
                }
            }
            vec![Block::CodeBlock { language, code }]
        }
        "horizontalRule" => vec![Block::HorizontalRule],
        "table" => {
            let mut rows = Vec::new();
            if let Some(row_nodes) = node.get("content").and_then(|v| v.as_array()) {
                for r in row_nodes {
                    let mut cells = Vec::new();
                    if let Some(cell_nodes) = r.get("content").and_then(|v| v.as_array()) {
                        for c in cell_nodes {
                            let is_header =
                                c.get("type").and_then(|v| v.as_str()) == Some("tableHeader");
                            let attrs = c.get("attrs");
                            let background = attrs
                                .and_then(|a| a.get("backgroundColor"))
                                .and_then(|v| v.as_str())
                                .filter(|s| !s.trim().is_empty())
                                .map(str::to_string);
                            let colspan = attrs
                                .and_then(|a| a.get("colspan"))
                                .and_then(parse_u32_attr)
                                .unwrap_or(1)
                                .max(1);
                            let blocks = c
                                .get("content")
                                .and_then(|v| v.as_array())
                                .map(|arr| arr.iter().flat_map(parse_pm_block).collect())
                                .unwrap_or_default();
                            cells.push(TableCellData {
                                is_header,
                                blocks,
                                background,
                                colspan,
                            });
                        }
                    }
                    if !cells.is_empty() {
                        rows.push(cells);
                    }
                }
            }
            vec![Block::Table { rows }]
        }
        "image" => {
            let attrs = node.get("attrs");
            let src = attrs
                .and_then(|a| a.get("src"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let alt = attrs
                .and_then(|a| a.get("alt"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let width_px = attrs.and_then(|a| a.get("width")).and_then(parse_u32_attr);
            let align = attrs
                .and_then(|a| a.get("align"))
                .and_then(|v| v.as_str())
                .map(str::to_string);
            let caption = attrs
                .and_then(|a| a.get("caption"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(str::to_string);
            vec![Block::Image {
                src,
                alt,
                width_px,
                align,
                caption,
            }]
        }
        _ => {
            if let Some(children) = node.get("content").and_then(|v| v.as_array()) {
                children.iter().flat_map(parse_pm_block).collect()
            } else {
                vec![]
            }
        }
    }
}

fn parse_pm_list_items(list_node: &Value, is_task: bool) -> Vec<ListItem> {
    let mut items = Vec::new();
    if let Some(children) = list_node.get("content").and_then(|v| v.as_array()) {
        for ch in children {
            let checked = if is_task {
                Some(
                    ch.get("attrs")
                        .and_then(|a| a.get("checked"))
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false),
                )
            } else {
                None
            };
            let blocks = ch
                .get("content")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().flat_map(parse_pm_block).collect())
                .unwrap_or_default();
            items.push(ListItem { checked, blocks });
        }
    }
    items
}

fn parse_pm_inlines(node: &Value) -> Vec<Inline> {
    node.get("content")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().flat_map(parse_pm_inline).collect())
        .unwrap_or_default()
}

fn parse_pm_inline(node: &Value) -> Vec<Inline> {
    let node_type = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
    match node_type {
        "text" => {
            let text = node
                .get("text")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let mut marks = TextMarks::default();
            if let Some(mark_arr) = node.get("marks").and_then(|v| v.as_array()) {
                for m in mark_arr {
                    let mtype = m.get("type").and_then(|v| v.as_str()).unwrap_or("");
                    let attrs = m.get("attrs");
                    match mtype {
                        "bold" => marks.bold = true,
                        "italic" => marks.italic = true,
                        "underline" => marks.underline = true,
                        "strike" => marks.strike = true,
                        "code" => marks.code = true,
                        "superscript" => marks.superscript = true,
                        "subscript" => marks.subscript = true,
                        "link" => {
                            marks.link = attrs
                                .and_then(|a| a.get("href"))
                                .and_then(|v| v.as_str())
                                .map(str::to_string);
                        }
                        "highlight" => {
                            marks.highlight = attrs
                                .and_then(|a| a.get("color"))
                                .and_then(|v| v.as_str())
                                .map(str::to_string)
                                .or_else(|| Some("#FEF08A".to_string()));
                        }
                        "textStyle" => {
                            if let Some(c) = attrs
                                .and_then(|a| a.get("color"))
                                .and_then(|v| v.as_str())
                            {
                                marks.color = Some(c.to_string());
                            }
                            if let Some(ff) = attrs
                                .and_then(|a| a.get("fontFamily"))
                                .and_then(|v| v.as_str())
                            {
                                marks.font_family = Some(ff.to_string());
                            }
                            if let Some(fs) = attrs
                                .and_then(|a| a.get("fontSize"))
                                .and_then(|v| v.as_str())
                            {
                                let num: String = fs
                                    .chars()
                                    .take_while(|c| c.is_ascii_digit() || *c == '.')
                                    .collect();
                                if let Ok(px) = num.parse::<f32>() {
                                    marks.font_size_px = Some(px);
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            vec![Inline::Text { text, marks }]
        }
        "hardBreak" => vec![Inline::HardBreak],
        "smartChip" => {
            let label = node
                .get("attrs")
                .and_then(|a| a.get("label"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if label.is_empty() {
                vec![]
            } else {
                vec![Inline::Text {
                    text: label.to_string(),
                    marks: TextMarks::default(),
                }]
            }
        }
        _ => vec![],
    }
}

// ==================== LIGHTWEIGHT HTML -> EXPORTDOC PARSER (FOR BATCH EXPORT) ====================

pub fn doc_from_html(title: &str, html: &str) -> ExportDoc {
    let mut blocks = Vec::new();
    let tokens = tokenize_html(html);
    let mut idx = 0;
    parse_html_blocks(&tokens, &mut idx, None, &mut blocks);
    ExportDoc {
        title: title.trim().to_string(),
        blocks,
    }
}

#[derive(Debug)]
enum HtmlToken {
    Start {
        tag: String,
        attrs: HashMap<String, String>,
        self_closing: bool,
    },
    End(String),
    Text(String),
}

fn tokenize_html(input: &str) -> Vec<HtmlToken> {
    let mut tokens = Vec::new();
    let bytes = input.as_bytes();
    let mut i = 0;
    let len = bytes.len();

    while i < len {
        if bytes[i] == b'<' {
            // Skip comments
            if input[i..].starts_with("<!--") {
                if let Some(end) = input[i + 4..].find("-->") {
                    i = i + 4 + end + 3;
                    continue;
                } else {
                    break;
                }
            }
            if let Some(rel_end) = input[i..].find('>') {
                let raw_tag = input[i + 1..i + rel_end].trim();
                i += rel_end + 1;
                if raw_tag.is_empty() || raw_tag.starts_with('!') || raw_tag.starts_with('?') {
                    continue;
                }
                if let Some(rest) = raw_tag.strip_prefix('/') {
                    let tag = rest
                        .split_whitespace()
                        .next()
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    if !tag.is_empty() {
                        tokens.push(HtmlToken::End(tag));
                    }
                } else {
                    let self_closing = raw_tag.ends_with('/');
                    let cleaned = raw_tag.trim_end_matches('/').trim();
                    let (tag, attrs) = parse_tag_and_attrs(cleaned);
                    if !tag.is_empty() {
                        let is_void = matches!(
                            tag.as_str(),
                            "br" | "hr" | "img" | "input" | "meta" | "link" | "col"
                        );
                        tokens.push(HtmlToken::Start {
                            tag,
                            attrs,
                            self_closing: self_closing || is_void,
                        });
                    }
                }
            } else {
                break;
            }
        } else {
            let start = i;
            while i < len && bytes[i] != b'<' {
                i += 1;
            }
            let text = decode_html_entities(&input[start..i]);
            if !text.is_empty() {
                tokens.push(HtmlToken::Text(text));
            }
        }
    }
    tokens
}

fn parse_tag_and_attrs(s: &str) -> (String, HashMap<String, String>) {
    let mut attrs = HashMap::new();
    let mut chars = s.char_indices().peekable();
    let mut tag_end = s.len();
    for (idx, c) in s.char_indices() {
        if c.is_whitespace() {
            tag_end = idx;
            break;
        }
    }
    let tag = s[..tag_end].to_ascii_lowercase();
    let mut rest = s[tag_end..].trim();

    let _ = chars.peek();
    while !rest.is_empty() {
        let mut name_end = 0;
        for (idx, c) in rest.char_indices() {
            if c == '=' || c.is_whitespace() {
                name_end = idx;
                break;
            }
            name_end = idx + c.len_utf8();
        }
        let name = rest[..name_end].trim().to_ascii_lowercase();
        rest = rest[name_end..].trim_start();
        if name.is_empty() {
            break;
        }
        if let Some(after_eq) = rest.strip_prefix('=') {
            rest = after_eq.trim_start();
            if let Some(quote) = rest.chars().next().filter(|c| *c == '"' || *c == '\'') {
                let inner = &rest[1..];
                if let Some(end_q) = inner.find(quote) {
                    attrs.insert(name, decode_html_entities(&inner[..end_q]));
                    rest = inner[end_q + 1..].trim_start();
                } else {
                    attrs.insert(name, decode_html_entities(inner));
                    break;
                }
            } else {
                let end_v = rest
                    .find(|c: char| c.is_whitespace())
                    .unwrap_or(rest.len());
                attrs.insert(name, decode_html_entities(&rest[..end_v]));
                rest = rest[end_v..].trim_start();
            }
        } else {
            attrs.insert(name, String::new());
        }
    }

    (tag, attrs)
}

pub fn decode_html_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let bytes = s.as_bytes();
    while i < bytes.len() {
        if bytes[i] == b'&' {
            if let Some(semi) = s[i..].find(';') {
                let entity = &s[i + 1..i + semi];
                let decoded = match entity {
                    "amp" => Some("&".to_string()),
                    "lt" => Some("<".to_string()),
                    "gt" => Some(">".to_string()),
                    "quot" => Some("\"".to_string()),
                    "apos" | "#39" => Some("'".to_string()),
                    "nbsp" => Some("\u{00A0}".to_string()),
                    _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                        u32::from_str_radix(&entity[2..], 16)
                            .ok()
                            .and_then(char::from_u32)
                            .map(|c| c.to_string())
                    }
                    _ if entity.starts_with('#') => entity[1..]
                        .parse::<u32>()
                        .ok()
                        .and_then(char::from_u32)
                        .map(|c| c.to_string()),
                    _ => None,
                };
                if let Some(rep) = decoded {
                    out.push_str(&rep);
                    i += semi + 1;
                    continue;
                }
            }
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn parse_css_style(style_attr: Option<&String>) -> HashMap<String, String> {
    let mut map = HashMap::new();
    if let Some(raw) = style_attr {
        for decl in raw.split(';') {
            if let Some((k, v)) = decl.split_once(':') {
                map.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
            }
        }
    }
    map
}

fn para_style_from_attrs(attrs: &HashMap<String, String>) -> ParaStyle {
    let css = parse_css_style(attrs.get("style"));
    let parse_pt = |val: &str| -> Option<u32> {
        let digits: String = val
            .chars()
            .take_while(|c| c.is_ascii_digit() || *c == '.')
            .collect();
        digits.parse::<f32>().ok().map(|n| {
            if val.contains("px") {
                (n * 0.75).round() as u32
            } else {
                n.round() as u32
            }
        })
    };
    ParaStyle {
        align: css.get("text-align").cloned(),
        line_height: css.get("line-height").cloned(),
        space_before: css.get("margin-top").and_then(|s| parse_pt(s)),
        space_after: css.get("margin-bottom").and_then(|s| parse_pt(s)),
    }
}

fn parse_html_blocks(
    tokens: &[HtmlToken],
    idx: &mut usize,
    stop_tag: Option<&str>,
    out: &mut Vec<Block>,
) {
    while *idx < tokens.len() {
        match &tokens[*idx] {
            HtmlToken::End(t) => {
                if stop_tag == Some(t.as_str()) {
                    *idx += 1;
                    return;
                }
                *idx += 1;
            }
            HtmlToken::Text(txt) => {
                if !txt.trim().is_empty() {
                    out.push(Block::Paragraph {
                        inlines: vec![Inline::Text {
                            text: txt.clone(),
                            marks: TextMarks::default(),
                        }],
                        style: ParaStyle::default(),
                    });
                }
                *idx += 1;
            }
            HtmlToken::Start {
                tag,
                attrs,
                self_closing,
            } => {
                let tag_s = tag.as_str();
                match tag_s {
                    "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                        let level = tag_s.as_bytes()[1] - b'0';
                        let style = para_style_from_attrs(attrs);
                        *idx += 1;
                        let mut inlines = Vec::new();
                        if !*self_closing {
                            parse_html_inlines(tokens, idx, tag_s, &TextMarks::default(), &mut inlines);
                        }
                        out.push(Block::Heading {
                            level,
                            inlines,
                            style,
                        });
                    }
                    "p" => {
                        let style = para_style_from_attrs(attrs);
                        *idx += 1;
                        let mut inlines = Vec::new();
                        if !*self_closing {
                            parse_html_inlines(tokens, idx, "p", &TextMarks::default(), &mut inlines);
                        }
                        out.push(Block::Paragraph { inlines, style });
                    }
                    "hr" => {
                        let is_page_break = attrs.get("data-type").map(String::as_str) == Some("page-break");
                        *idx += 1;
                        if is_page_break {
                            out.push(Block::PageBreak);
                        } else {
                            out.push(Block::HorizontalRule);
                        }
                    }
                    "aside" if attrs.get("data-callout").is_some() => {
                        let variant = attrs
                            .get("data-callout")
                            .cloned()
                            .unwrap_or_else(|| "info".to_string());
                        *idx += 1;
                        let mut inner = Vec::new();
                        if !*self_closing {
                            parse_html_blocks(tokens, idx, Some("aside"), &mut inner);
                        }
                        out.push(Block::Callout {
                            variant,
                            blocks: inner,
                        });
                    }
                    "details" => {
                        let summary = attrs
                            .get("data-summary")
                            .cloned()
                            .unwrap_or_else(|| "Sección desplegable".to_string());
                        *idx += 1;
                        let mut inner = Vec::new();
                        if !*self_closing {
                            parse_html_blocks(tokens, idx, Some("details"), &mut inner);
                        }
                        out.push(Block::Toggle {
                            summary,
                            blocks: inner,
                        });
                    }
                    "img" => {
                        let src = attrs.get("src").cloned().unwrap_or_default();
                        let alt = attrs.get("alt").cloned().unwrap_or_default();
                        let width_px = attrs
                            .get("width")
                            .or_else(|| attrs.get("data-width"))
                            .and_then(|s| s.trim_end_matches("px").parse::<u32>().ok());
                        let align = attrs.get("data-align").cloned();
                        let caption = attrs
                            .get("data-caption")
                            .filter(|s| !s.trim().is_empty())
                            .cloned();
                        *idx += 1;
                        out.push(Block::Image {
                            src,
                            alt,
                            width_px,
                            align,
                            caption,
                        });
                    }
                    "blockquote" => {
                        *idx += 1;
                        let mut inner = Vec::new();
                        if !*self_closing {
                            parse_html_blocks(tokens, idx, Some("blockquote"), &mut inner);
                        }
                        out.push(Block::Blockquote(inner));
                    }
                    "pre" => {
                        *idx += 1;
                        let mut code = String::new();
                        let mut language = None;
                        if !*self_closing {
                            while *idx < tokens.len() {
                                match &tokens[*idx] {
                                    HtmlToken::End(t) if t == "pre" => {
                                        *idx += 1;
                                        break;
                                    }
                                    HtmlToken::Start {
                                        tag: inner_tag,
                                        attrs: inner_attrs,
                                        ..
                                    } if inner_tag == "code" => {
                                        if let Some(cls) = inner_attrs.get("class") {
                                            for part in cls.split_whitespace() {
                                                if let Some(lang) = part.strip_prefix("language-") {
                                                    language = Some(lang.to_string());
                                                }
                                            }
                                        }
                                        *idx += 1;
                                    }
                                    HtmlToken::Text(t) => {
                                        code.push_str(t);
                                        *idx += 1;
                                    }
                                    _ => {
                                        *idx += 1;
                                    }
                                }
                            }
                        }
                        out.push(Block::CodeBlock { language, code });
                    }
                    "ul" | "ol" => {
                        let is_task = attrs.get("data-type").map(String::as_str) == Some("taskList");
                        let is_ordered = tag_s == "ol";
                        *idx += 1;
                        let mut items = Vec::new();
                        if !*self_closing {
                            while *idx < tokens.len() {
                                match &tokens[*idx] {
                                    HtmlToken::End(t) if t == tag_s => {
                                        *idx += 1;
                                        break;
                                    }
                                    HtmlToken::Start {
                                        tag: li_tag,
                                        attrs: li_attrs,
                                        self_closing: li_sc,
                                    } if li_tag == "li" => {
                                        let checked = if is_task
                                            || li_attrs.get("data-type").map(String::as_str)
                                                == Some("taskItem")
                                        {
                                            Some(
                                                li_attrs
                                                    .get("data-checked")
                                                    .map(|v| v == "true")
                                                    .unwrap_or(false),
                                            )
                                        } else {
                                            None
                                        };
                                        *idx += 1;
                                        let mut li_blocks = Vec::new();
                                        if !*li_sc {
                                            parse_html_blocks(
                                                tokens,
                                                idx,
                                                Some("li"),
                                                &mut li_blocks,
                                            );
                                        }
                                        items.push(ListItem {
                                            checked,
                                            blocks: li_blocks,
                                        });
                                    }
                                    _ => {
                                        *idx += 1;
                                    }
                                }
                            }
                        }
                        if is_task {
                            out.push(Block::TaskList(items));
                        } else if is_ordered {
                            out.push(Block::OrderedList(items));
                        } else {
                            out.push(Block::BulletList(items));
                        }
                    }
                    "table" => {
                        *idx += 1;
                        let mut rows = Vec::new();
                        if !*self_closing {
                            while *idx < tokens.len() {
                                match &tokens[*idx] {
                                    HtmlToken::End(t) if t == "table" => {
                                        *idx += 1;
                                        break;
                                    }
                                    HtmlToken::Start {
                                        tag: tr_tag,
                                        self_closing: tr_sc,
                                        ..
                                    } if tr_tag == "tr" => {
                                        *idx += 1;
                                        let mut cells = Vec::new();
                                        if !*tr_sc {
                                            while *idx < tokens.len() {
                                                match &tokens[*idx] {
                                                    HtmlToken::End(t) if t == "tr" => {
                                                        *idx += 1;
                                                        break;
                                                    }
                                                    HtmlToken::Start {
                                                        tag: c_tag,
                                                        attrs: c_attrs,
                                                        self_closing: c_sc,
                                                    } if c_tag == "th" || c_tag == "td" => {
                                                        let is_header = c_tag == "th";
                                                        let background = c_attrs
                                                            .get("data-bg")
                                                            .filter(|s| !s.trim().is_empty())
                                                            .cloned();
                                                        let colspan = c_attrs
                                                            .get("colspan")
                                                            .and_then(|s| s.parse::<u32>().ok())
                                                            .unwrap_or(1)
                                                            .max(1);
                                                        let end_c = c_tag.clone();
                                                        *idx += 1;
                                                        let mut c_blocks = Vec::new();
                                                        if !*c_sc {
                                                            parse_html_blocks(
                                                                tokens,
                                                                idx,
                                                                Some(end_c.as_str()),
                                                                &mut c_blocks,
                                                            );
                                                        }
                                                        cells.push(TableCellData {
                                                            is_header,
                                                            blocks: c_blocks,
                                                            background,
                                                            colspan,
                                                        });
                                                    }
                                                    _ => {
                                                        *idx += 1;
                                                    }
                                                }
                                            }
                                        }
                                        if !cells.is_empty() {
                                            rows.push(cells);
                                        }
                                    }
                                    _ => {
                                        *idx += 1;
                                    }
                                }
                            }
                        }
                        out.push(Block::Table { rows });
                    }
                    "label" | "script" | "style" => {
                        let skip_end = tag_s.to_string();
                        *idx += 1;
                        if !*self_closing {
                            while *idx < tokens.len() {
                                if let HtmlToken::End(t) = &tokens[*idx] {
                                    if t == &skip_end {
                                        *idx += 1;
                                        break;
                                    }
                                }
                                *idx += 1;
                            }
                        }
                    }
                    "div" | "figure" | "section" | "article" | "main" | "body" => {
                        let end_tag = tag_s.to_string();
                        *idx += 1;
                        if !*self_closing {
                            parse_html_blocks(tokens, idx, Some(&end_tag), out);
                        }
                    }
                    _ => {
                        *idx += 1;
                    }
                }
            }
        }
    }
}

fn parse_html_inlines(
    tokens: &[HtmlToken],
    idx: &mut usize,
    stop_tag: &str,
    marks: &TextMarks,
    out: &mut Vec<Inline>,
) {
    while *idx < tokens.len() {
        match &tokens[*idx] {
            HtmlToken::End(t) => {
                *idx += 1;
                if t == stop_tag {
                    return;
                }
            }
            HtmlToken::Text(txt) => {
                out.push(Inline::Text {
                    text: txt.clone(),
                    marks: marks.clone(),
                });
                *idx += 1;
            }
            HtmlToken::Start {
                tag,
                attrs,
                self_closing,
            } => {
                let tag_s = tag.as_str();
                if tag_s == "br" {
                    out.push(Inline::HardBreak);
                    *idx += 1;
                    continue;
                }
                let mut next_marks = marks.clone();
                match tag_s {
                    "strong" | "b" => next_marks.bold = true,
                    "em" | "i" => next_marks.italic = true,
                    "u" => next_marks.underline = true,
                    "s" | "del" | "strike" => next_marks.strike = true,
                    "code" => next_marks.code = true,
                    "sup" => next_marks.superscript = true,
                    "sub" => next_marks.subscript = true,
                    "mark" => {
                        let css = parse_css_style(attrs.get("style"));
                        next_marks.highlight = css
                            .get("background-color")
                            .cloned()
                            .or_else(|| attrs.get("data-color").cloned())
                            .or_else(|| Some("#FEF08A".to_string()));
                    }
                    "a" => {
                        next_marks.link = attrs.get("href").cloned();
                    }
                    "span" => {
                        let css = parse_css_style(attrs.get("style"));
                        if let Some(c) = css.get("color") {
                            next_marks.color = Some(c.clone());
                        }
                        if let Some(ff) = css.get("font-family") {
                            next_marks.font_family = Some(ff.clone());
                        }
                        if let Some(fs) = css.get("font-size") {
                            let num: String = fs
                                .chars()
                                .take_while(|c| c.is_ascii_digit() || *c == '.')
                                .collect();
                            if let Ok(px) = num.parse::<f32>() {
                                next_marks.font_size_px = Some(px);
                            }
                        }
                    }
                    _ => {}
                }
                *idx += 1;
                if !*self_closing {
                    parse_html_inlines(tokens, idx, tag_s, &next_marks, out);
                }
            }
        }
    }
}

// ==================== 1. PLAIN TEXT (.txt) RENDERER ====================

pub fn render_txt(doc: &ExportDoc) -> String {
    let mut out = String::new();
    if !doc.title.is_empty() {
        out.push_str(&doc.title);
        out.push('\n');
        out.push_str(&"=".repeat(doc.title.chars().count().max(3)));
        out.push_str("\n\n");
    }
    render_txt_blocks(&doc.blocks, 0, &mut out);
    out.trim_end().to_string() + "\n"
}

fn inlines_to_plain(inlines: &[Inline]) -> String {
    let mut s = String::new();
    for item in inlines {
        match item {
            Inline::Text { text, marks } => {
                s.push_str(text);
                if let Some(url) = &marks.link {
                    if !url.is_empty() && text.trim() != url.trim() {
                        s.push_str(&format!(" ({url})"));
                    }
                }
            }
            Inline::HardBreak => s.push('\n'),
        }
    }
    s
}

fn render_txt_blocks(blocks: &[Block], indent: usize, out: &mut String) {
    let pad = "  ".repeat(indent);
    for block in blocks {
        match block {
            Block::Heading { level, inlines, .. } => {
                let text = inlines_to_plain(inlines);
                out.push_str(&pad);
                if *level == 1 {
                    out.push_str(&text.to_uppercase());
                    out.push('\n');
                    out.push_str(&pad);
                    out.push_str(&"-".repeat(text.chars().count().max(3)));
                    out.push_str("\n\n");
                } else {
                    out.push_str(&text);
                    out.push_str("\n\n");
                }
            }
            Block::Paragraph { inlines, .. } => {
                let text = inlines_to_plain(inlines);
                for line in text.lines() {
                    out.push_str(&pad);
                    out.push_str(line);
                    out.push('\n');
                }
                if text.is_empty() {
                    out.push('\n');
                } else {
                    out.push('\n');
                }
            }
            Block::BulletList(items) => {
                for item in items {
                    render_txt_list_item(item, "• ", indent, out);
                }
                out.push('\n');
            }
            Block::OrderedList(items) => {
                for (i, item) in items.iter().enumerate() {
                    render_txt_list_item(item, &format!("{}. ", i + 1), indent, out);
                }
                out.push('\n');
            }
            Block::TaskList(items) => {
                for item in items {
                    let prefix = if item.checked == Some(true) {
                        "[x] "
                    } else {
                        "[ ] "
                    };
                    render_txt_list_item(item, prefix, indent, out);
                }
                out.push('\n');
            }
            Block::Blockquote(inner) => {
                let mut tmp = String::new();
                render_txt_blocks(inner, 0, &mut tmp);
                for line in tmp.trim_end().lines() {
                    out.push_str(&pad);
                    out.push_str("> ");
                    out.push_str(line);
                    out.push('\n');
                }
                out.push('\n');
            }
            Block::CodeBlock { language, code } => {
                out.push_str(&pad);
                out.push_str("---");
                if let Some(l) = language {
                    out.push_str(&format!(" {l} "));
                }
                out.push_str("---\n");
                for line in code.lines() {
                    out.push_str(&pad);
                    out.push_str("  ");
                    out.push_str(line);
                    out.push('\n');
                }
                out.push_str(&pad);
                out.push_str("------\n\n");
            }
            Block::HorizontalRule => {
                out.push_str(&pad);
                out.push_str("────────────────────────────────────────\n\n");
            }
            Block::PageBreak => {
                out.push_str(&pad);
                out.push_str("================ SALTO DE PÁGINA ================\n\n");
            }
            Block::Callout { variant, blocks } => {
                let label = match variant.as_str() {
                    "warning" => "ADVERTENCIA",
                    "tip" => "CONSEJO",
                    "important" => "IMPORTANTE",
                    _ => "NOTA",
                };
                out.push_str(&format!("{pad}[{label}]\n"));
                render_txt_blocks(blocks, indent + 1, out);
                out.push('\n');
            }
            Block::Toggle { summary, blocks } => {
                out.push_str(&format!("{pad}▸ {summary}\n"));
                render_txt_blocks(blocks, indent + 1, out);
                out.push('\n');
            }
            Block::Table { rows } => {
                if !rows.is_empty() {
                    let grid: Vec<Vec<String>> = rows
                        .iter()
                        .map(|r| {
                            r.iter()
                                .map(|c| {
                                    let mut tmp = String::new();
                                    render_txt_blocks(&c.blocks, 0, &mut tmp);
                                    tmp.split_whitespace().collect::<Vec<_>>().join(" ")
                                })
                                .collect()
                        })
                        .collect();
                    let cols = grid.iter().map(|r| r.len()).max().unwrap_or(0);
                    let mut widths = vec![3usize; cols];
                    for r in &grid {
                        for (ci, cell) in r.iter().enumerate() {
                            widths[ci] = widths[ci].max(cell.chars().count());
                        }
                    }
                    let sep: String = widths
                        .iter()
                        .map(|w| "-".repeat(*w + 2))
                        .collect::<Vec<_>>()
                        .join("+");
                    let border = format!("{pad}+{sep}+\n");
                    out.push_str(&border);
                    for (ri, r) in grid.iter().enumerate() {
                        out.push_str(&pad);
                        out.push('|');
                        for (ci, w) in widths.iter().enumerate() {
                            let val = r.get(ci).map(String::as_str).unwrap_or("");
                            let pad_len = w.saturating_sub(val.chars().count());
                            out.push(' ');
                            out.push_str(val);
                            out.push_str(&" ".repeat(pad_len));
                            out.push_str(" |");
                        }
                        out.push('\n');
                        if ri == 0 || ri + 1 == grid.len() {
                            out.push_str(&border);
                        }
                    }
                    out.push('\n');
                }
            }
            Block::Image { alt, caption, .. } => {
                let label = caption
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .or(if alt.is_empty() { None } else { Some(alt.as_str()) })
                    .unwrap_or("Imagen");
                out.push_str(&pad);
                out.push_str(&format!("[Imagen: {label}]\n\n"));
            }
        }
    }
}

fn render_txt_list_item(item: &ListItem, prefix: &str, indent: usize, out: &mut String) {
    let pad = "  ".repeat(indent);
    let mut first = true;
    for b in &item.blocks {
        match b {
            Block::Paragraph { inlines, .. } if first => {
                first = false;
                out.push_str(&pad);
                out.push_str(prefix);
                out.push_str(&inlines_to_plain(inlines));
                out.push('\n');
            }
            Block::BulletList(_) | Block::OrderedList(_) | Block::TaskList(_) => {
                render_txt_blocks(std::slice::from_ref(b), indent + 1, out);
            }
            _ => {
                let mut tmp = String::new();
                render_txt_blocks(std::slice::from_ref(b), 0, &mut tmp);
                for line in tmp.trim_end().lines() {
                    out.push_str(&pad);
                    if first {
                        out.push_str(prefix);
                        first = false;
                    } else {
                        out.push_str("  ");
                    }
                    out.push_str(line);
                    out.push('\n');
                }
            }
        }
    }
}

// ==================== 2. MARKDOWN (.md) RENDERER ====================

pub fn render_markdown(doc: &ExportDoc) -> String {
    let mut out = String::new();
    let first_is_same_h1 = matches!(
        doc.blocks.first(),
        Some(Block::Heading { level: 1, inlines, .. })
            if inlines_to_plain(inlines).trim().eq_ignore_ascii_case(doc.title.trim())
    );
    if !doc.title.is_empty() && !first_is_same_h1 {
        out.push_str(&format!("# {}\n\n", doc.title));
    }
    render_md_blocks(&doc.blocks, 0, &mut out);
    out.trim_end().to_string() + "\n"
}

fn render_md_inlines(inlines: &[Inline]) -> String {
    let mut s = String::new();
    for item in inlines {
        match item {
            Inline::HardBreak => s.push_str("  \n"),
            Inline::Text { text, marks } => {
                let mut chunk = text.clone();
                if marks.code {
                    chunk = format!("`{}`", chunk.replace('`', "\\`"));
                } else {
                    if marks.bold {
                        chunk = format!("**{chunk}**");
                    }
                    if marks.italic {
                        chunk = format!("*{chunk}*");
                    }
                    if marks.strike {
                        chunk = format!("~~{chunk}~~");
                    }
                    if marks.underline {
                        chunk = format!("<u>{chunk}</u>");
                    }
                    if marks.superscript {
                        chunk = format!("<sup>{chunk}</sup>");
                    }
                    if marks.subscript {
                        chunk = format!("<sub>{chunk}</sub>");
                    }
                    if marks.highlight.is_some() {
                        chunk = format!("=={chunk}==");
                    }
                }
                if let Some(url) = &marks.link {
                    if !url.is_empty() {
                        chunk = format!("[{chunk}]({url})");
                    }
                }
                s.push_str(&chunk);
            }
        }
    }
    s
}

fn render_md_blocks(blocks: &[Block], indent: usize, out: &mut String) {
    let pad = "  ".repeat(indent);
    for block in blocks {
        match block {
            Block::Heading { level, inlines, .. } => {
                let hashes = "#".repeat((*level as usize).clamp(1, 6));
                out.push_str(&format!("{pad}{hashes} {}\n\n", render_md_inlines(inlines)));
            }
            Block::Paragraph { inlines, .. } => {
                let line = render_md_inlines(inlines);
                if !line.is_empty() {
                    out.push_str(&pad);
                    out.push_str(&line);
                    out.push_str("\n\n");
                }
            }
            Block::BulletList(items) => {
                for item in items {
                    render_md_list_item(item, "- ", indent, out);
                }
                if indent == 0 {
                    out.push('\n');
                }
            }
            Block::OrderedList(items) => {
                for (i, item) in items.iter().enumerate() {
                    render_md_list_item(item, &format!("{}. ", i + 1), indent, out);
                }
                if indent == 0 {
                    out.push('\n');
                }
            }
            Block::TaskList(items) => {
                for item in items {
                    let prefix = if item.checked == Some(true) {
                        "- [x] "
                    } else {
                        "- [ ] "
                    };
                    render_md_list_item(item, prefix, indent, out);
                }
                if indent == 0 {
                    out.push('\n');
                }
            }
            Block::Blockquote(inner) => {
                let mut tmp = String::new();
                render_md_blocks(inner, 0, &mut tmp);
                for line in tmp.trim_end().lines() {
                    out.push_str(&pad);
                    out.push_str("> ");
                    out.push_str(line);
                    out.push('\n');
                }
                out.push('\n');
            }
            Block::CodeBlock { language, code } => {
                out.push_str(&pad);
                out.push_str("```");
                if let Some(l) = language {
                    out.push_str(l);
                }
                out.push('\n');
                out.push_str(code);
                if !code.ends_with('\n') {
                    out.push('\n');
                }
                out.push_str(&pad);
                out.push_str("```\n\n");
            }
            Block::HorizontalRule => {
                out.push_str(&pad);
                out.push_str("---\n\n");
            }
            Block::PageBreak => {
                out.push_str(&pad);
                out.push_str("\n---\n\n");
            }
            Block::Callout { variant, blocks } => {
                let label = match variant.as_str() {
                    "warning" => "WARNING",
                    "tip" => "TIP",
                    "important" => "IMPORTANT",
                    _ => "NOTE",
                };
                let mut tmp = String::new();
                render_md_blocks(blocks, 0, &mut tmp);
                out.push_str(&format!("{pad}> [!{label}]\n"));
                for line in tmp.trim_end().lines() {
                    out.push_str(&format!("{pad}> {line}\n"));
                }
                out.push('\n');
            }
            Block::Toggle { summary, blocks } => {
                let mut tmp = String::new();
                render_md_blocks(blocks, 0, &mut tmp);
                out.push_str(&format!(
                    "{pad}<details>\n{pad}<summary>{summary}</summary>\n\n{}\n{pad}</details>\n\n",
                    tmp.trim_end()
                ));
            }
            Block::Table { rows } => {
                if !rows.is_empty() {
                    let cols = rows.iter().map(|r| r.len()).max().unwrap_or(0);
                    for (ri, r) in rows.iter().enumerate() {
                        out.push_str(&pad);
                        out.push('|');
                        for ci in 0..cols {
                            let cell_md = r
                                .get(ci)
                                .map(|c| {
                                    let mut tmp = String::new();
                                    render_md_blocks(&c.blocks, 0, &mut tmp);
                                    tmp.trim().replace('\n', "<br>").replace('|', "\\|")
                                })
                                .unwrap_or_default();
                            out.push_str(&format!(" {cell_md} |"));
                        }
                        out.push('\n');
                        if ri == 0 {
                            out.push_str(&pad);
                            out.push('|');
                            for _ in 0..cols {
                                out.push_str(" --- |");
                            }
                            out.push('\n');
                        }
                    }
                    out.push('\n');
                }
            }
            Block::Image {
                src, alt, caption, ..
            } => {
                let label = caption
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(alt.as_str());
                out.push_str(&format!("{pad}![{label}]({src})\n\n"));
            }
        }
    }
}

fn render_md_list_item(item: &ListItem, prefix: &str, indent: usize, out: &mut String) {
    let pad = "  ".repeat(indent);
    let mut first = true;
    for b in &item.blocks {
        match b {
            Block::Paragraph { inlines, .. } if first => {
                first = false;
                out.push_str(&pad);
                out.push_str(prefix);
                out.push_str(&render_md_inlines(inlines));
                out.push('\n');
            }
            Block::BulletList(_) | Block::OrderedList(_) | Block::TaskList(_) => {
                render_md_blocks(std::slice::from_ref(b), indent + 1, out);
            }
            _ => {
                let mut tmp = String::new();
                render_md_blocks(std::slice::from_ref(b), 0, &mut tmp);
                for line in tmp.trim_end().lines() {
                    out.push_str(&pad);
                    if first {
                        out.push_str(prefix);
                        first = false;
                    } else {
                        out.push_str("  ");
                    }
                    out.push_str(line);
                    out.push('\n');
                }
            }
        }
    }
}

// ==================== 3. STANDALONE HTML5 (.html) RENDERER ====================

pub fn escape_xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn render_html_standalone(title: &str, body_html: &str) -> String {
    let safe_title = escape_xml(if title.trim().is_empty() {
        "Sin título"
    } else {
        title.trim()
    });
    format!(
        r#"<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>{safe_title}</title>
<style>
  @page {{ size: A4; margin: 18mm 16mm; }}
  * {{ box-sizing: border-box; }}
  body {{
    font-family: 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif;
    font-size: 15px;
    line-height: 1.68;
    color: #0f172a;
    background: #ffffff;
    max-width: 780px;
    margin: 32px auto;
    padding: 0 24px 48px;
  }}
  .doc-title {{
    font-size: 28px;
    font-weight: 700;
    letter-spacing: -0.02em;
    margin: 0 0 18px;
    padding-bottom: 10px;
    border-bottom: 1px solid #e2e8f0;
  }}
  h1 {{ font-size: 23px; margin: 1.2em 0 0.45em; line-height: 1.3; }}
  h2 {{ font-size: 19px; margin: 1.1em 0 0.4em; line-height: 1.35; }}
  h3 {{ font-size: 16px; margin: 1em 0 0.35em; line-height: 1.4; }}
  p {{ margin: 0 0 0.7em; }}
  ul, ol {{ padding-left: 24px; margin: 0.4em 0 0.9em; }}
  ul[data-type="taskList"] {{ list-style: none; padding-left: 4px; }}
  ul[data-type="taskList"] li {{ display: flex; align-items: flex-start; gap: 8px; margin: 4px 0; }}
  ul[data-type="taskList"] li > label input {{ margin-top: 4px; }}
  ul[data-type="taskList"] li[data-checked="true"] > div {{ text-decoration: line-through; color: #64748b; }}
  blockquote {{
    border-left: 3px solid #2563eb;
    margin: 0.9em 0;
    padding: 6px 14px;
    background: #f8fafc;
    color: #334155;
    border-radius: 0 6px 6px 0;
  }}
  code {{
    font-family: Consolas, 'Courier New', monospace;
    font-size: 0.9em;
    background: #f1f5f9;
    padding: 1px 5px;
    border-radius: 4px;
  }}
  pre {{
    background: #0f172a;
    color: #e2e8f0;
    padding: 14px 16px;
    border-radius: 8px;
    overflow-x: auto;
    font-size: 13px;
    line-height: 1.55;
  }}
  pre code {{ background: transparent; padding: 0; color: inherit; }}
  hr {{ border: none; border-top: 1px solid #cbd5e1; margin: 18px 0; }}
  a {{ color: #2563eb; text-decoration: underline; }}
  mark {{ padding: 0 2px; border-radius: 2px; }}
  table {{ border-collapse: collapse; width: 100%; margin: 14px 0; table-layout: fixed; }}
  th, td {{ border: 1px solid #cbd5e1; padding: 8px 10px; vertical-align: top; word-break: break-word; }}
  th {{ background: #f8fafc; font-weight: 600; text-align: left; }}
  img {{ max-width: 100%; height: auto; border-radius: 6px; display: block; }}
  figure.minerva-figure {{ margin: 14px 0; }}
  figure.minerva-figure[data-align="center"] img {{ margin-left: auto; margin-right: auto; }}
  figure.minerva-figure[data-align="right"] img {{ margin-left: auto; }}
  figure.minerva-figure figcaption {{ font-size: 12.5px; color: #64748b; margin-top: 6px; text-align: center; }}
  aside.minerva-callout {{ border-left: 4px solid #2563eb; background: #eff6ff; padding: 10px 14px; border-radius: 0 8px 8px 0; margin: 12px 0; }}
  aside.minerva-callout[data-callout="tip"] {{ border-left-color: #059669; background: #ecfdf5; }}
  aside.minerva-callout[data-callout="warning"] {{ border-left-color: #d97706; background: #fffbeb; }}
  aside.minerva-callout[data-callout="important"] {{ border-left-color: #dc2626; background: #fef2f2; }}
  hr[data-type="page-break"] {{ border: none; border-top: 1px dashed #94a3b8; margin: 20px 0; page-break-before: always; break-before: page; }}
  details.minerva-toggle {{ border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 12px; margin: 10px 0; background: #f8fafc; }}
  details.minerva-toggle > summary {{ font-weight: 600; cursor: pointer; }}
  .minerva-smart-chip {{ display: inline-flex; align-items: center; gap: 4px; background: #eff6ff; color: #1d4ed8; padding: 1px 7px; border-radius: 999px; font-size: 0.9em; font-weight: 600; }}
  @media print {{
    body {{ margin: 0; padding: 0; max-width: none; }}
    pre {{ white-space: pre-wrap; word-break: break-word; }}
    hr[data-type="page-break"] {{ border: none; margin: 0; height: 0; }}
  }}
</style>
</head>
<body>
<h1 class="doc-title">{safe_title}</h1>
{body_html}
</body>
</html>"#
    )
}

// ==================== IMAGE DATA-URI DECODER ====================

struct DecodedImage {
    bytes: Vec<u8>,
    ext: String,
    mime: String,
    width_px: u32,
    height_px: u32,
}

fn decode_data_uri_image(src: &str) -> Option<DecodedImage> {
    let rest = src.strip_prefix("data:")?;
    let (meta, b64) = rest.split_once(",")?;
    if !meta.contains(";base64") {
        return None;
    }
    let mime = meta.split(';').next()?.trim().to_ascii_lowercase();
    let ext = match mime.as_str() {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/bmp" => "bmp",
        _ => "png",
    }
    .to_string();
    let cleaned: String = b64.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(cleaned)
        .ok()?;
    let (w, h) = probe_image_dimensions(&bytes).unwrap_or((640, 420));
    Some(DecodedImage {
        bytes,
        ext,
        mime,
        width_px: w,
        height_px: h,
    })
}

fn probe_image_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    // PNG header
    if bytes.len() >= 24 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    }
    // JPEG SOF0/SOF2
    if bytes.len() >= 4 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
        let mut i = 2;
        while i + 9 < bytes.len() {
            if bytes[i] != 0xFF {
                break;
            }
            let marker = bytes[i + 1];
            i += 2;
            if marker == 0xD9 || marker == 0xDA {
                break;
            }
            if i + 2 > bytes.len() {
                break;
            }
            let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
            if seg_len < 2 || i + seg_len > bytes.len() {
                break;
            }
            if matches!(marker, 0xC0 | 0xC1 | 0xC2) && seg_len >= 7 {
                let h = u16::from_be_bytes([bytes[i + 3], bytes[i + 4]]) as u32;
                let w = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
                if w > 0 && h > 0 {
                    return Some((w, h));
                }
            }
            i += seg_len;
        }
    }
    // GIF header
    if bytes.len() >= 10 && (&bytes[0..6] == b"GIF87a" || &bytes[0..6] == b"GIF89a") {
        let w = u16::from_le_bytes([bytes[6], bytes[7]]) as u32;
        let h = u16::from_le_bytes([bytes[8], bytes[9]]) as u32;
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    }
    None
}

// ==================== 4. MICROSOFT WORD (.docx) OOXML RENDERER ====================

struct DocxCtx {
    rels: Vec<(String, String, String, bool)>, // (rId, type, target, external)
    media: Vec<(String, Vec<u8>, String)>,     // (filename, bytes, ext)
    next_rel_id: usize,
    next_docpr_id: usize,
}

impl DocxCtx {
    fn new() -> Self {
        Self {
            rels: Vec::new(),
            media: Vec::new(),
            next_rel_id: 10,
            next_docpr_id: 1,
        }
    }

    fn add_hyperlink(&mut self, url: &str) -> String {
        let rid = format!("rId{}", self.next_rel_id);
        self.next_rel_id += 1;
        self.rels.push((
            rid.clone(),
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink".into(),
            url.to_string(),
            true,
        ));
        rid
    }

    fn add_image(&mut self, img: DecodedImage) -> (String, usize, u32, u32) {
        let idx = self.media.len() + 1;
        let filename = format!("image{idx}.{}", img.ext);
        let rid = format!("rId{}", self.next_rel_id);
        self.next_rel_id += 1;
        let docpr = self.next_docpr_id;
        self.next_docpr_id += 1;
        self.rels.push((
            rid.clone(),
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image".into(),
            format!("media/{filename}"),
            false,
        ));
        let w = img.width_px;
        let h = img.height_px;
        self.media.push((filename, img.bytes, img.ext));
        (rid, docpr, w, h)
    }
}

pub fn render_docx(doc: &ExportDoc) -> Result<Vec<u8>, String> {
    let mut ctx = DocxCtx::new();
    let mut body_xml = String::new();

    if !doc.title.is_empty() {
        body_xml.push_str(&format!(
            "<w:p><w:pPr><w:pStyle w:val=\"Title\"/><w:spacing w:after=\"200\"/></w:pPr><w:r><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>",
            escape_xml(&doc.title)
        ));
    }

    render_docx_blocks(&doc.blocks, &mut ctx, &mut body_xml, None, 0);

    body_xml.push_str(
        "<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"1134\" w:right=\"1134\" w:bottom=\"1134\" w:left=\"1134\"/></w:sectPr>",
    );

    let document_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
            xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
<w:body>{body_xml}</w:body>
</w:document>"#
    );

    let mut content_types = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Default Extension="gif" ContentType="image/gif"/>
  <Default Extension="webp" ContentType="image/webp"/>
  <Default Extension="bmp" ContentType="image/bmp"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>"#,
    );
    let _ = &mut content_types;

    let root_rels = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"#;

    let mut doc_rels = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>"#,
    );
    for (rid, rtype, target, external) in &ctx.rels {
        let mode = if *external { " TargetMode=\"External\"" } else { "" };
        doc_rels.push_str(&format!(
            "\n  <Relationship Id=\"{rid}\" Type=\"{rtype}\" Target=\"{}\"{mode}/>",
            escape_xml(target)
        ));
    }
    doc_rels.push_str("\n</Relationships>");

    let styles_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/><w:color w:val="0F172A"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:sz w:val="44"/><w:color w:val="0F172A"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:spacing w:before="240" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="34"/><w:color w:val="0F172A"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:spacing w:before="200" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:color w:val="1E293B"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:spacing w:before="160" w:after="60"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/><w:color w:val="334155"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="2563EB"/></w:pBdr><w:ind w:left="360"/><w:shd w:val="clear" w:fill="F8FAFC"/></w:pPr><w:rPr><w:i/><w:color w:val="334155"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:pPr><w:shd w:val="clear" w:fill="F1F5F9"/><w:spacing w:before="80" w:after="80" w:line="240" w:lineRule="auto"/><w:ind w:left="160" w:right="160"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/><w:color w:val="0F172A"/></w:rPr></w:style>
</w:styles>"#;

    let numbering_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="540" w:hanging="260"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="◦"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1080" w:hanging="260"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="▪"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1620" w:hanging="260"/></w:pPr></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="2">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="540" w:hanging="260"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1080" w:hanging="260"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="lowerRoman"/><w:lvlText w:val="%3."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1620" w:hanging="260"/></w:pPr></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
</w:numbering>"#;

    let mut buf = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut buf);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        let write_entry = |z: &mut ZipWriter<&mut Cursor<Vec<u8>>>, name: &str, data: &[u8]| -> Result<(), String> {
            z.start_file(name, opts).map_err(|e| e.to_string())?;
            z.write_all(data).map_err(|e| e.to_string())
        };

        write_entry(&mut zip, "[Content_Types].xml", content_types.as_bytes())?;
        write_entry(&mut zip, "_rels/.rels", root_rels.as_bytes())?;
        write_entry(&mut zip, "word/document.xml", document_xml.as_bytes())?;
        write_entry(&mut zip, "word/_rels/document.xml.rels", doc_rels.as_bytes())?;
        write_entry(&mut zip, "word/styles.xml", styles_xml.as_bytes())?;
        write_entry(&mut zip, "word/numbering.xml", numbering_xml.as_bytes())?;

        for (filename, bytes, _) in &ctx.media {
            write_entry(&mut zip, &format!("word/media/{filename}"), bytes)?;
        }
        zip.finish().map_err(|e| e.to_string())?;
    }

    Ok(buf.into_inner())
}

fn docx_ppr(
    style_id: Option<&str>,
    style: &ParaStyle,
    list_num_id: Option<u8>,
    list_level: usize,
) -> String {
    let mut inner = String::new();
    if let Some(sid) = style_id {
        inner.push_str(&format!("<w:pStyle w:val=\"{sid}\"/>"));
    }
    if let Some(num_id) = list_num_id {
        let lvl = list_level.min(2);
        inner.push_str(&format!(
            "<w:numPr><w:ilvl w:val=\"{lvl}\"/><w:numId w:val=\"{num_id}\"/></w:numPr>"
        ));
    }
    if let Some(al) = &style.align {
        let val = match al.as_str() {
            "center" => "center",
            "right" => "right",
            "justify" => "both",
            _ => "left",
        };
        inner.push_str(&format!("<w:jc w:val=\"{val}\"/>"));
    }
    let mut sp_attrs = String::new();
    if let Some(sb) = style.space_before {
        sp_attrs.push_str(&format!(" w:before=\"{}\"", sb * 20));
    }
    if let Some(sa) = style.space_after {
        sp_attrs.push_str(&format!(" w:after=\"{}\"", sa * 20));
    }
    if let Some(lh) = &style.line_height {
        if let Ok(mult) = lh.parse::<f32>() {
            let line_val = (mult * 240.0).round() as u32;
            sp_attrs.push_str(&format!(" w:line=\"{line_val}\" w:lineRule=\"auto\""));
        }
    }
    if !sp_attrs.is_empty() {
        inner.push_str(&format!("<w:spacing{sp_attrs}/>"));
    }
    if inner.is_empty() {
        String::new()
    } else {
        format!("<w:pPr>{inner}</w:pPr>")
    }
}

fn clean_hex_color(c: &str) -> Option<String> {
    let t = c.trim();
    if let Some(hex) = t.strip_prefix('#') {
        if hex.len() == 6 && hex.chars().all(|ch| ch.is_ascii_hexdigit()) {
            return Some(hex.to_ascii_uppercase());
        }
        if hex.len() == 3 && hex.chars().all(|ch| ch.is_ascii_hexdigit()) {
            let mut full = String::with_capacity(6);
            for ch in hex.chars() {
                full.push(ch);
                full.push(ch);
            }
            return Some(full.to_ascii_uppercase());
        }
    }
    if let Some(inner) = t.strip_prefix("rgb(").and_then(|s| s.strip_suffix(')')) {
        let parts: Vec<u8> = inner
            .split(',')
            .filter_map(|p| p.trim().parse::<u8>().ok())
            .collect();
        if parts.len() == 3 {
            return Some(format!("{:02X}{:02X}{:02X}", parts[0], parts[1], parts[2]));
        }
    }
    None
}

fn docx_runs(inlines: &[Inline], ctx: &mut DocxCtx) -> String {
    let mut xml = String::new();
    for item in inlines {
        match item {
            Inline::HardBreak => xml.push_str("<w:r><w:br/></w:r>"),
            Inline::Text { text, marks } => {
                let mut rpr = String::new();
                if marks.bold {
                    rpr.push_str("<w:b/>");
                }
                if marks.italic {
                    rpr.push_str("<w:i/>");
                }
                if marks.underline || marks.link.is_some() {
                    rpr.push_str("<w:u w:val=\"single\"/>");
                }
                if marks.strike {
                    rpr.push_str("<w:strike/>");
                }
                if marks.superscript {
                    rpr.push_str("<w:vertAlign w:val=\"superscript\"/>");
                } else if marks.subscript {
                    rpr.push_str("<w:vertAlign w:val=\"subscript\"/>");
                }
                if marks.code {
                    rpr.push_str("<w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\"/>");
                    rpr.push_str("<w:shd w:val=\"clear\" w:fill=\"F1F5F9\"/>");
                } else if let Some(ff) = &marks.font_family {
                    let primary = ff
                        .split(',')
                        .next()
                        .unwrap_or("")
                        .trim()
                        .trim_matches('\'')
                        .trim_matches('"');
                    if !primary.is_empty() {
                        let esc = escape_xml(primary);
                        rpr.push_str(&format!("<w:rFonts w:ascii=\"{esc}\" w:hAnsi=\"{esc}\"/>"));
                    }
                }
                if let Some(px) = marks.font_size_px {
                    // px -> pt (0.75) -> half-points (* 2) => px * 1.5
                    let half_pts = (px * 1.5).round().clamp(10.0, 240.0) as u32;
                    rpr.push_str(&format!("<w:sz w:val=\"{half_pts}\"/><w:szCs w:val=\"{half_pts}\"/>"));
                }
                if let Some(c) = marks.color.as_deref().and_then(clean_hex_color) {
                    rpr.push_str(&format!("<w:color w:val=\"{c}\"/>"));
                } else if marks.link.is_some() {
                    rpr.push_str("<w:color w:val=\"2563EB\"/>");
                }
                if let Some(hl) = marks.highlight.as_deref().and_then(clean_hex_color) {
                    rpr.push_str(&format!("<w:shd w:val=\"clear\" w:fill=\"{hl}\"/>"));
                }

                let rpr_tag = if rpr.is_empty() {
                    String::new()
                } else {
                    format!("<w:rPr>{rpr}</w:rPr>")
                };
                let run = format!(
                    "<w:r>{rpr_tag}<w:t xml:space=\"preserve\">{}</w:t></w:r>",
                    escape_xml(text)
                );

                if let Some(url) = &marks.link {
                    if !url.is_empty() {
                        let rid = ctx.add_hyperlink(url);
                        xml.push_str(&format!("<w:hyperlink r:id=\"{rid}\">{run}</w:hyperlink>"));
                    } else {
                        xml.push_str(&run);
                    }
                } else {
                    xml.push_str(&run);
                }
            }
        }
    }
    xml
}

fn render_docx_blocks(
    blocks: &[Block],
    ctx: &mut DocxCtx,
    out: &mut String,
    list_num_id: Option<u8>,
    list_level: usize,
) {
    for block in blocks {
        match block {
            Block::Heading {
                level,
                inlines,
                style,
            } => {
                let sid = match level {
                    1 => "Heading1",
                    2 => "Heading2",
                    _ => "Heading3",
                };
                let ppr = docx_ppr(Some(sid), style, None, 0);
                let runs = docx_runs(inlines, ctx);
                out.push_str(&format!("<w:p>{ppr}{runs}</w:p>"));
            }
            Block::Paragraph { inlines, style } => {
                let ppr = docx_ppr(None, style, list_num_id, list_level);
                let runs = docx_runs(inlines, ctx);
                out.push_str(&format!("<w:p>{ppr}{runs}</w:p>"));
            }
            Block::BulletList(items) => {
                for item in items {
                    render_docx_list_item(item, ctx, out, Some(1), list_level);
                }
            }
            Block::OrderedList(items) => {
                for item in items {
                    render_docx_list_item(item, ctx, out, Some(2), list_level);
                }
            }
            Block::TaskList(items) => {
                for item in items {
                    let prefix = if item.checked == Some(true) {
                        "☑ "
                    } else {
                        "☐ "
                    };
                    let mut first = true;
                    for b in &item.blocks {
                        if first {
                            if let Block::Paragraph { inlines, style } = b {
                                first = false;
                                let mut prefixed = vec![Inline::Text {
                                    text: prefix.to_string(),
                                    marks: TextMarks::default(),
                                }];
                                prefixed.extend(inlines.clone());
                                let ppr = docx_ppr(None, style, None, 0);
                                let runs = docx_runs(&prefixed, ctx);
                                out.push_str(&format!("<w:p>{ppr}{runs}</w:p>"));
                                continue;
                            }
                        }
                        render_docx_blocks(std::slice::from_ref(b), ctx, out, None, list_level + 1);
                    }
                }
            }
            Block::Blockquote(inner) => {
                for b in inner {
                    match b {
                        Block::Paragraph { inlines, style } => {
                            let ppr = docx_ppr(Some("Quote"), style, None, 0);
                            let runs = docx_runs(inlines, ctx);
                            out.push_str(&format!("<w:p>{ppr}{runs}</w:p>"));
                        }
                        _ => render_docx_blocks(std::slice::from_ref(b), ctx, out, None, list_level),
                    }
                }
            }
            Block::CodeBlock { code, .. } => {
                for line in code.lines() {
                    out.push_str(&format!(
                        "<w:p><w:pPr><w:pStyle w:val=\"CodeBlock\"/></w:pPr><w:r><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>",
                        escape_xml(line)
                    ));
                }
            }
            Block::HorizontalRule => {
                out.push_str("<w:p><w:pPr><w:pBdr><w:bottom w:val=\"single\" w:sz=\"6\" w:space=\"1\" w:color=\"CBD5E1\"/></w:pBdr></w:pPr></w:p>");
            }
            Block::PageBreak => {
                out.push_str("<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>");
            }
            Block::Callout { variant, blocks } => {
                let (border, fill, label) = match variant.as_str() {
                    "tip" => ("059669", "ECFDF5", "Consejo"),
                    "warning" => ("D97706", "FFFBEB", "Advertencia"),
                    "important" => ("DC2626", "FEF2F2", "Importante"),
                    _ => ("2563EB", "EFF6FF", "Información"),
                };
                out.push_str(&format!(
                    "<w:tbl><w:tblPr><w:tblW w:w=\"9638\" w:type=\"dxa\"/><w:tblBorders>\
                     <w:top w:val=\"none\"/><w:right w:val=\"none\"/><w:bottom w:val=\"none\"/>\
                     <w:left w:val=\"single\" w:sz=\"18\" w:color=\"{border}\"/>\
                     </w:tblBorders></w:tblPr><w:tr><w:tc><w:tcPr><w:tcW w:w=\"9638\" w:type=\"dxa\"/>\
                     <w:shd w:val=\"clear\" w:fill=\"{fill}\"/></w:tcPr>\
                     <w:p><w:r><w:rPr><w:b/><w:color w:val=\"{border}\"/></w:rPr><w:t>{label}</w:t></w:r></w:p>"
                ));
                render_docx_blocks(blocks, ctx, out, None, 0);
                out.push_str("</w:tc></w:tr></w:tbl><w:p/>");
            }
            Block::Toggle { summary, blocks } => {
                out.push_str(&format!(
                    "<w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space=\"preserve\">▸ {}</w:t></w:r></w:p>",
                    escape_xml(summary)
                ));
                render_docx_blocks(blocks, ctx, out, None, 0);
            }
            Block::Table { rows } => {
                if !rows.is_empty() {
                    out.push_str(
                        "<w:tbl><w:tblPr><w:tblW w:w=\"9638\" w:type=\"dxa\"/><w:tblBorders>\
                         <w:top w:val=\"single\" w:sz=\"4\" w:color=\"CBD5E1\"/>\
                         <w:left w:val=\"single\" w:sz=\"4\" w:color=\"CBD5E1\"/>\
                         <w:bottom w:val=\"single\" w:sz=\"4\" w:color=\"CBD5E1\"/>\
                         <w:right w:val=\"single\" w:sz=\"4\" w:color=\"CBD5E1\"/>\
                         <w:insideH w:val=\"single\" w:sz=\"4\" w:color=\"CBD5E1\"/>\
                         <w:insideV w:val=\"single\" w:sz=\"4\" w:color=\"CBD5E1\"/>\
                         </w:tblBorders></w:tblPr>",
                    );
                    for row in rows {
                        out.push_str("<w:tr>");
                        let total_span: u32 = row.iter().map(|c| c.colspan.max(1)).sum::<u32>().max(1);
                        for cell in row {
                            let col_w = ((9638usize * (cell.colspan.max(1) as usize)) / (total_span as usize)).max(800);
                            let grid_span = if cell.colspan > 1 {
                                format!("<w:gridSpan w:val=\"{}\"/>", cell.colspan)
                            } else {
                                String::new()
                            };
                            let shd = if let Some(bg) = cell.background.as_deref() {
                                let hex = bg.trim_start_matches('#').to_ascii_uppercase();
                                if hex.len() == 6 && hex.chars().all(|ch| ch.is_ascii_hexdigit()) {
                                    format!("<w:shd w:val=\"clear\" w:fill=\"{hex}\"/>")
                                } else {
                                    String::new()
                                }
                            } else if cell.is_header {
                                "<w:shd w:val=\"clear\" w:fill=\"F1F5F9\"/>".to_string()
                            } else {
                                String::new()
                            };
                            out.push_str(&format!(
                                "<w:tc><w:tcPr><w:tcW w:w=\"{col_w}\" w:type=\"dxa\"/>{grid_span}{shd}</w:tcPr>"
                            ));
                            if cell.blocks.is_empty() {
                                out.push_str("<w:p/>");
                            } else {
                                render_docx_blocks(&cell.blocks, ctx, out, None, 0);
                            }
                            out.push_str("</w:tc>");
                        }
                        out.push_str("</w:tr>");
                    }
                    out.push_str("</w:tbl>");
                }
            }
            Block::Image {
                src,
                alt,
                width_px,
                align,
                caption,
            } => {
                if let Some(decoded) = decode_data_uri_image(src) {
                    let (rid, docpr, orig_w, orig_h) = ctx.add_image(decoded);
                    let target_w = width_px.unwrap_or(orig_w).clamp(60, 580);
                    let aspect = (orig_h as f64) / (orig_w.max(1) as f64);
                    let target_h = ((target_w as f64) * aspect).round().max(40.0) as u64;
                    let cx = (target_w as u64) * 9525;
                    let cy = target_h * 9525;
                    let jc = match align.as_deref() {
                        Some("center") => "<w:pPr><w:jc w:val=\"center\"/></w:pPr>",
                        Some("right") => "<w:pPr><w:jc w:val=\"right\"/></w:pPr>",
                        _ => "",
                    };
                    let name_esc = escape_xml(if alt.is_empty() { "Imagen" } else { alt });
                    out.push_str(&format!(
                        "<w:p>{jc}<w:r><w:drawing><wp:inline distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\">\
                         <wp:extent cx=\"{cx}\" cy=\"{cy}\"/>\
                         <wp:docPr id=\"{docpr}\" name=\"{name_esc}\"/>\
                         <a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\">\
                         <pic:pic><pic:nvPicPr><pic:cNvPr id=\"{docpr}\" name=\"{name_esc}\"/><pic:cNvPicPr/></pic:nvPicPr>\
                         <pic:blipFill><a:blip r:embed=\"{rid}\"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>\
                         <pic:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm>\
                         <a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>\
                         </a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"
                    ));
                    if let Some(cap) = caption {
                        out.push_str(&format!(
                            "<w:p><w:pPr><w:jc w:val=\"center\"/></w:pPr><w:r><w:rPr><w:i/><w:sz w:val=\"19\"/><w:color w:val=\"64748B\"/></w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>",
                            escape_xml(cap)
                        ));
                    }
                }
            }
        }
    }
}

fn render_docx_list_item(
    item: &ListItem,
    ctx: &mut DocxCtx,
    out: &mut String,
    num_id: Option<u8>,
    list_level: usize,
) {
    let mut first = true;
    for b in &item.blocks {
        match b {
            Block::Paragraph { inlines, style } => {
                let nid = if first { num_id } else { None };
                first = false;
                let ppr = docx_ppr(None, style, nid, list_level);
                let runs = docx_runs(inlines, ctx);
                out.push_str(&format!("<w:p>{ppr}{runs}</w:p>"));
            }
            Block::BulletList(_) | Block::OrderedList(_) | Block::TaskList(_) => {
                render_docx_blocks(std::slice::from_ref(b), ctx, out, None, list_level + 1);
            }
            _ => {
                render_docx_blocks(std::slice::from_ref(b), ctx, out, None, list_level);
            }
        }
    }
}

// ==================== 5. OPENDOCUMENT TEXT (.odt) RENDERER ====================

struct OdtCtx {
    auto_styles: Vec<String>,
    text_style_map: HashMap<String, String>,
    para_style_map: HashMap<String, String>,
    pictures: Vec<(String, Vec<u8>, String)>, // (path, bytes, mime)
}

impl OdtCtx {
    fn new() -> Self {
        Self {
            auto_styles: Vec::new(),
            text_style_map: HashMap::new(),
            para_style_map: HashMap::new(),
            pictures: Vec::new(),
        }
    }

    fn text_style_for(&mut self, marks: &TextMarks) -> Option<String> {
        let mut attrs = String::new();
        if marks.bold {
            attrs.push_str(" fo:font-weight=\"bold\"");
        }
        if marks.italic {
            attrs.push_str(" fo:font-style=\"italic\"");
        }
        if marks.underline {
            attrs.push_str(" style:text-underline-style=\"solid\" style:text-underline-width=\"auto\"");
        }
        if marks.strike {
            attrs.push_str(" style:text-line-through-style=\"solid\"");
        }
        if marks.superscript {
            attrs.push_str(" style:text-position=\"super 65%\"");
        } else if marks.subscript {
            attrs.push_str(" style:text-position=\"sub 65%\"");
        }
        if marks.code {
            attrs.push_str(" style:font-name=\"Consolas\" fo:background-color=\"#F1F5F9\"");
        } else if let Some(ff) = &marks.font_family {
            let primary = ff
                .split(',')
                .next()
                .unwrap_or("")
                .trim()
                .trim_matches('\'')
                .trim_matches('"');
            if !primary.is_empty() {
                attrs.push_str(&format!(" fo:font-family=\"{}\"", escape_xml(primary)));
            }
        }
        if let Some(px) = marks.font_size_px {
            let pt = (px * 0.75).clamp(6.0, 144.0);
            attrs.push_str(&format!(" fo:font-size=\"{pt:.1}pt\""));
        }
        if let Some(c) = marks.color.as_deref().and_then(clean_hex_color) {
            attrs.push_str(&format!(" fo:color=\"#{c}\""));
        }
        if let Some(hl) = marks.highlight.as_deref().and_then(clean_hex_color) {
            attrs.push_str(&format!(" fo:background-color=\"#{hl}\""));
        }

        if attrs.is_empty() {
            return None;
        }
        if let Some(existing) = self.text_style_map.get(&attrs) {
            return Some(existing.clone());
        }
        let name = format!("T{}", self.text_style_map.len() + 1);
        self.auto_styles.push(format!(
            "<style:style style:name=\"{name}\" style:family=\"text\"><style:text-properties{attrs}/></style:style>"
        ));
        self.text_style_map.insert(attrs, name.clone());
        Some(name)
    }

    fn para_style_for(&mut self, parent: &str, style: &ParaStyle) -> String {
        let mut attrs = String::new();
        if let Some(al) = &style.align {
            let val = match al.as_str() {
                "center" => "center",
                "right" => "end",
                "justify" => "justify",
                _ => "start",
            };
            attrs.push_str(&format!(" fo:text-align=\"{val}\""));
        }
        if let Some(lh) = &style.line_height {
            if let Ok(mult) = lh.parse::<f32>() {
                let pct = (mult * 100.0).round() as u32;
                attrs.push_str(&format!(" fo:line-height=\"{pct}%\""));
            }
        }
        if let Some(sb) = style.space_before {
            attrs.push_str(&format!(" fo:margin-top=\"{sb}pt\""));
        }
        if let Some(sa) = style.space_after {
            attrs.push_str(&format!(" fo:margin-bottom=\"{sa}pt\""));
        }
        if attrs.is_empty() {
            return parent.to_string();
        }
        let key = format!("{parent}|{attrs}");
        if let Some(existing) = self.para_style_map.get(&key) {
            return existing.clone();
        }
        let name = format!("P{}", self.para_style_map.len() + 1);
        self.auto_styles.push(format!(
            "<style:style style:name=\"{name}\" style:family=\"paragraph\" style:parent-style-name=\"{parent}\"><style:paragraph-properties{attrs}/></style:style>"
        ));
        self.para_style_map.insert(key, name.clone());
        name
    }
}

pub fn render_odt(doc: &ExportDoc) -> Result<Vec<u8>, String> {
    let mut ctx = OdtCtx::new();
    let mut body = String::new();

    if !doc.title.is_empty() {
        body.push_str(&format!(
            "<text:p text:style-name=\"Title\">{}</text:p>",
            escape_xml(&doc.title)
        ));
    }

    render_odt_blocks(&doc.blocks, &mut ctx, &mut body);

    let auto_styles_xml = ctx.auto_styles.join("\n    ");
    let content_xml = format!(
        r##"<?xml version="1.0" encoding="UTF-8"?>
<office:document-content
  xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
  xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
  xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"
  xmlns:xlink="http://www.w3.org/1999/xlink"
  xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"
  office:version="1.2">
  <office:automatic-styles>
    <style:style style:name="MinervaTable" style:family="table"><style:table-properties style:width="17cm" table:align="margins"/></style:style>
    <style:style style:name="MinervaCell" style:family="table-cell"><style:table-cell-properties fo:padding="0.16cm" fo:border="0.5pt solid #CBD5E1"/></style:style>
    <style:style style:name="MinervaHeaderCell" style:family="table-cell"><style:table-cell-properties fo:padding="0.16cm" fo:border="0.5pt solid #CBD5E1" fo:background-color="#F1F5F9"/></style:style>
    {auto_styles_xml}
  </office:automatic-styles>
  <office:body>
    <office:text>
      {body}
    </office:text>
  </office:body>
</office:document-content>"##
    );

    let styles_xml = r##"<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles
  xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
  xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
  xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
  xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"
  office:version="1.2">
  <office:styles>
    <style:default-style style:family="paragraph">
      <style:paragraph-properties fo:margin-bottom="6pt" fo:line-height="120%"/>
      <style:text-properties fo:font-family="Segoe UI" fo:font-size="11pt" fo:color="#0F172A"/>
    </style:default-style>
    <style:style style:name="Standard" style:family="paragraph"/>
    <style:style style:name="Title" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="12pt"/><style:text-properties fo:font-size="22pt" fo:font-weight="bold"/></style:style>
    <style:style style:name="Heading_1" style:family="paragraph"><style:paragraph-properties fo:margin-top="12pt" fo:margin-bottom="6pt"/><style:text-properties fo:font-size="17pt" fo:font-weight="bold"/></style:style>
    <style:style style:name="Heading_2" style:family="paragraph"><style:paragraph-properties fo:margin-top="10pt" fo:margin-bottom="4pt"/><style:text-properties fo:font-size="14pt" fo:font-weight="bold"/></style:style>
    <style:style style:name="Heading_3" style:family="paragraph"><style:paragraph-properties fo:margin-top="8pt" fo:margin-bottom="4pt"/><style:text-properties fo:font-size="12pt" fo:font-weight="bold"/></style:style>
    <style:style style:name="Quote" style:family="paragraph"><style:paragraph-properties fo:margin-left="0.6cm" fo:padding-left="0.3cm" fo:border-left="2pt solid #2563EB" fo:background-color="#F8FAFC"/><style:text-properties fo:font-style="italic" fo:color="#334155"/></style:style>
    <style:style style:name="CodeBlock" style:family="paragraph"><style:paragraph-properties fo:background-color="#F1F5F9" fo:padding="0.15cm" fo:margin-top="2pt" fo:margin-bottom="2pt"/><style:text-properties fo:font-family="Consolas" fo:font-size="9.5pt"/></style:style>
    <style:style style:name="HR" style:family="paragraph"><style:paragraph-properties fo:border-bottom="0.75pt solid #CBD5E1" fo:margin-top="8pt" fo:margin-bottom="8pt"/></style:style>
    <text:list-style style:name="LBullet">
      <text:list-level-style-bullet text:level="1" text:bullet-char="•"><style:list-level-properties text:space-before="0.5cm" text:min-label-width="0.4cm"/></text:list-level-style-bullet>
      <text:list-level-style-bullet text:level="2" text:bullet-char="◦"><style:list-level-properties text:space-before="1.0cm" text:min-label-width="0.4cm"/></text:list-level-style-bullet>
    </text:list-style>
    <text:list-style style:name="LNumber">
      <text:list-level-style-number text:level="1" style:num-suffix="." style:num-format="1"><style:list-level-properties text:space-before="0.5cm" text:min-label-width="0.45cm"/></text:list-level-style-number>
      <text:list-level-style-number text:level="2" style:num-suffix="." style:num-format="a"><style:list-level-properties text:space-before="1.0cm" text:min-label-width="0.45cm"/></text:list-level-style-number>
    </text:list-style>
  </office:styles>
</office:document-styles>"##;

    let mut manifest = String::from(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">
  <manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>
  <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
  <manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>"#,
    );
    for (path, _, mime) in &ctx.pictures {
        manifest.push_str(&format!(
            "\n  <manifest:file-entry manifest:full-path=\"{path}\" manifest:media-type=\"{mime}\"/>"
        ));
    }
    manifest.push_str("\n</manifest:manifest>");

    let mut buf = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut buf);
        // ODF spec REQUIRES `mimetype` to be the very first entry, uncompressed (Stored)
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zip.start_file("mimetype", stored)
            .map_err(|e| e.to_string())?;
        zip.write_all(b"application/vnd.oasis.opendocument.text")
            .map_err(|e| e.to_string())?;

        let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        let write_entry = |z: &mut ZipWriter<&mut Cursor<Vec<u8>>>, name: &str, data: &[u8]| -> Result<(), String> {
            z.start_file(name, deflated).map_err(|e| e.to_string())?;
            z.write_all(data).map_err(|e| e.to_string())
        };

        write_entry(&mut zip, "META-INF/manifest.xml", manifest.as_bytes())?;
        write_entry(&mut zip, "styles.xml", styles_xml.as_bytes())?;
        write_entry(&mut zip, "content.xml", content_xml.as_bytes())?;
        for (path, bytes, _) in &ctx.pictures {
            write_entry(&mut zip, path, bytes)?;
        }
        zip.finish().map_err(|e| e.to_string())?;
    }

    Ok(buf.into_inner())
}

fn odt_inlines(inlines: &[Inline], ctx: &mut OdtCtx) -> String {
    let mut xml = String::new();
    for item in inlines {
        match item {
            Inline::HardBreak => xml.push_str("<text:line-break/>"),
            Inline::Text { text, marks } => {
                let esc = escape_xml(text);
                let styled = if let Some(tname) = ctx.text_style_for(marks) {
                    format!("<text:span text:style-name=\"{tname}\">{esc}</text:span>")
                } else {
                    esc
                };
                if let Some(url) = &marks.link {
                    if !url.is_empty() {
                        xml.push_str(&format!(
                            "<text:a xlink:type=\"simple\" xlink:href=\"{}\">{styled}</text:a>",
                            escape_xml(url)
                        ));
                    } else {
                        xml.push_str(&styled);
                    }
                } else {
                    xml.push_str(&styled);
                }
            }
        }
    }
    xml
}

fn render_odt_blocks(blocks: &[Block], ctx: &mut OdtCtx, out: &mut String) {
    for block in blocks {
        match block {
            Block::Heading {
                level,
                inlines,
                style,
            } => {
                let parent = match level {
                    1 => "Heading_1",
                    2 => "Heading_2",
                    _ => "Heading_3",
                };
                let sname = ctx.para_style_for(parent, style);
                let inner = odt_inlines(inlines, ctx);
                out.push_str(&format!(
                    "<text:h text:style-name=\"{sname}\" text:outline-level=\"{level}\">{inner}</text:h>"
                ));
            }
            Block::Paragraph { inlines, style } => {
                let sname = ctx.para_style_for("Standard", style);
                let inner = odt_inlines(inlines, ctx);
                out.push_str(&format!("<text:p text:style-name=\"{sname}\">{inner}</text:p>"));
            }
            Block::BulletList(items) => {
                out.push_str("<text:list text:style-name=\"LBullet\">");
                for item in items {
                    out.push_str("<text:list-item>");
                    render_odt_blocks(&item.blocks, ctx, out);
                    out.push_str("</text:list-item>");
                }
                out.push_str("</text:list>");
            }
            Block::OrderedList(items) => {
                out.push_str("<text:list text:style-name=\"LNumber\">");
                for item in items {
                    out.push_str("<text:list-item>");
                    render_odt_blocks(&item.blocks, ctx, out);
                    out.push_str("</text:list-item>");
                }
                out.push_str("</text:list>");
            }
            Block::TaskList(items) => {
                for item in items {
                    let prefix = if item.checked == Some(true) {
                        "☑ "
                    } else {
                        "☐ "
                    };
                    let mut first = true;
                    for b in &item.blocks {
                        if first {
                            if let Block::Paragraph { inlines, style } = b {
                                first = false;
                                let sname = ctx.para_style_for("Standard", style);
                                let inner = odt_inlines(inlines, ctx);
                                out.push_str(&format!(
                                    "<text:p text:style-name=\"{sname}\">{prefix}{inner}</text:p>"
                                ));
                                continue;
                            }
                        }
                        render_odt_blocks(std::slice::from_ref(b), ctx, out);
                    }
                }
            }
            Block::Blockquote(inner) => {
                for b in inner {
                    match b {
                        Block::Paragraph { inlines, style } => {
                            let sname = ctx.para_style_for("Quote", style);
                            let content = odt_inlines(inlines, ctx);
                            out.push_str(&format!(
                                "<text:p text:style-name=\"{sname}\">{content}</text:p>"
                            ));
                        }
                        _ => render_odt_blocks(std::slice::from_ref(b), ctx, out),
                    }
                }
            }
            Block::CodeBlock { code, .. } => {
                for line in code.lines() {
                    out.push_str(&format!(
                        "<text:p text:style-name=\"CodeBlock\">{}</text:p>",
                        escape_xml(line)
                    ));
                }
            }
            Block::HorizontalRule => {
                out.push_str("<text:p text:style-name=\"HR\"/>");
            }
            Block::PageBreak => {
                out.push_str("<text:p text:style-name=\"HR\"/>");
            }
            Block::Callout { variant, blocks } => {
                let label = match variant.as_str() {
                    "tip" => "Consejo",
                    "warning" => "Advertencia",
                    "important" => "Importante",
                    _ => "Información",
                };
                out.push_str(&format!(
                    "<text:p text:style-name=\"Quote\">[{}]</text:p>",
                    escape_xml(label)
                ));
                render_odt_blocks(blocks, ctx, out);
            }
            Block::Toggle { summary, blocks } => {
                out.push_str(&format!(
                    "<text:p text:style-name=\"Heading_20_3\">▸ {}</text:p>",
                    escape_xml(summary)
                ));
                render_odt_blocks(blocks, ctx, out);
            }
            Block::Table { rows } => {
                if !rows.is_empty() {
                    let cols = rows.iter().map(|r| r.len()).max().unwrap_or(1);
                    out.push_str("<table:table table:style-name=\"MinervaTable\">");
                    out.push_str(&format!(
                        "<table:table-column table:number-columns-repeated=\"{cols}\"/>"
                    ));
                    for row in rows {
                        out.push_str("<table:table-row>");
                        for cell in row {
                            let cstyle = if cell.is_header {
                                "MinervaHeaderCell"
                            } else {
                                "MinervaCell"
                            };
                            out.push_str(&format!("<table:table-cell table:style-name=\"{cstyle}\">"));
                            render_odt_blocks(&cell.blocks, ctx, out);
                            out.push_str("</table:table-cell>");
                        }
                        out.push_str("</table:table-row>");
                    }
                    out.push_str("</table:table>");
                }
            }
            Block::Image {
                src,
                alt,
                width_px,
                caption,
                ..
            } => {
                if let Some(decoded) = decode_data_uri_image(src) {
                    let idx = ctx.pictures.len() + 1;
                    let path = format!("Pictures/image{idx}.{}", decoded.ext);
                    let target_w = width_px.unwrap_or(decoded.width_px).clamp(60, 580);
                    let aspect = (decoded.height_px as f64) / (decoded.width_px.max(1) as f64);
                    let w_cm = (target_w as f64) * 0.026458;
                    let h_cm = w_cm * aspect;
                    ctx.pictures.push((path.clone(), decoded.bytes, decoded.mime));
                    let name_esc = escape_xml(if alt.is_empty() { "Imagen" } else { alt });
                    out.push_str(&format!(
                        "<text:p text:style-name=\"Standard\"><draw:frame draw:name=\"{name_esc}\" text:anchor-type=\"as-char\" svg:width=\"{w_cm:.2}cm\" svg:height=\"{h_cm:.2}cm\"><draw:image xlink:href=\"{path}\" xlink:type=\"simple\" xlink:show=\"embed\" xlink:actuate=\"onLoad\"/></draw:frame></text:p>"
                    ));
                    if let Some(cap) = caption {
                        out.push_str(&format!(
                            "<text:p text:style-name=\"Quote\">{}</text:p>",
                            escape_xml(cap)
                        ));
                    }
                }
            }
        }
    }
}

// ==================== DISPATCH & BATCH EXPORT ====================

pub fn render_note_bytes(
    format: &str,
    title: &str,
    html: &str,
    prosemirror_json: Option<&Value>,
) -> Result<Vec<u8>, String> {
    let fmt = format.trim().trim_start_matches('.').to_ascii_lowercase();
    if fmt == "html" || fmt == "htm" {
        return Ok(render_html_standalone(title, html).into_bytes());
    }
    let doc = match prosemirror_json {
        Some(json) => doc_from_prosemirror_json(title, json),
        None => doc_from_html(title, html),
    };
    match fmt.as_str() {
        "txt" => Ok(render_txt(&doc).into_bytes()),
        "md" | "markdown" => Ok(render_markdown(&doc).into_bytes()),
        "docx" => render_docx(&doc),
        "odt" => render_odt(&doc),
        _ => Err(format!("Formato de exportación no soportado: {format}")),
    }
}

pub fn write_bytes_to_file(path: &Path, bytes: &[u8], format: &str) -> Result<ExportResult, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("No se pudo crear el directorio de destino: {e}"))?;
    }
    std::fs::write(path, bytes)
        .map_err(|e| format!("No se pudo escribir el archivo exportado: {e}"))?;
    Ok(ExportResult {
        path: path.to_string_lossy().to_string(),
        format: format.to_string(),
        bytes_written: bytes.len() as u64,
    })
}

pub fn export_batch_zip(
    notes: &[Note],
    format: &str,
    target_zip: &Path,
) -> Result<ExportResult, String> {
    let ext = format.trim().trim_start_matches('.').to_ascii_lowercase();
    if !matches!(ext.as_str(), "txt" | "md" | "html" | "docx" | "odt") {
        return Err(format!("Formato de lote no soportado: {format}"));
    }
    if let Some(parent) = target_zip.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("No se pudo crear el directorio de exportación: {e}"))?;
    }

    let file = std::fs::File::create(target_zip)
        .map_err(|e| format!("No se pudo crear el archivo ZIP: {e}"))?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let mut used_names: HashMap<String, usize> = HashMap::new();
    for note in notes {
        let base = sanitize_filename(&note.title);
        let key = base.to_ascii_lowercase();
        let count = used_names.entry(key).or_insert(0);
        *count += 1;
        let filename = if *count == 1 {
            format!("{base}.{ext}")
        } else {
            format!("{base}-{count}.{ext}")
        };

        let bytes = render_note_bytes(&ext, &note.title, &note.content_html, None)?;
        zip.start_file(&filename, opts)
            .map_err(|e| format!("Error agregando {filename} al ZIP: {e}"))?;
        zip.write_all(&bytes)
            .map_err(|e| format!("Error escribiendo {filename} en ZIP: {e}"))?;
    }

    zip.finish()
        .map_err(|e| format!("Error cerrando archivo ZIP: {e}"))?;

    let bytes_written = std::fs::metadata(target_zip).map(|m| m.len()).unwrap_or(0);
    Ok(ExportResult {
        path: target_zip.to_string_lossy().to_string(),
        format: "zip".to_string(),
        bytes_written,
    })
}

// ==================== 6. NATIVE DIRECT PDF EXPORT (WINDOWS WEBVIEW2) ====================

#[cfg(target_os = "windows")]
pub async fn export_pdf_direct(
    app: &tauri::AppHandle,
    title: &str,
    html: &str,
    target_path: &Path,
) -> Result<ExportResult, String> {
    use std::sync::{Arc, Mutex};
    use tauri::webview::PageLoadEvent;
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2PrintSettings, ICoreWebView2_7,
    };
    use webview2_com::PrintToPdfCompletedHandler;
    use windows_core::{Interface, PCWSTR};

    if let Some(parent) = target_path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("No se pudo crear la carpeta destino del PDF: {e}"))?;
    }

    let standalone = render_html_standalone(title, html);
    let tmp_id = uuid::Uuid::new_v4().simple().to_string();
    let tmp_html_path = std::env::temp_dir().join(format!("minerva-pdf-{tmp_id}.html"));
    std::fs::write(&tmp_html_path, standalone.as_bytes())
        .map_err(|e| format!("Error creando HTML temporal para PDF: {e}"))?;

    let file_url = tauri::Url::from_file_path(&tmp_html_path)
        .map_err(|_| "No se pudo construir la URL temporal para PDF".to_string())?;

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
    let tx_slot = Arc::new(Mutex::new(Some(tx)));
    let target_buf = target_path.to_path_buf();
    let label = format!("minerva-pdf-worker-{}", &tmp_id[..8]);

    let tx_for_load = tx_slot.clone();
    let target_for_load = target_buf.clone();

    let worker_res = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(file_url))
        .title("Minerva PDF Export")
        .inner_size(880.0, 1180.0)
        .visible(false)
        .skip_taskbar(true)
        .on_page_load(move |window, payload| {
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            let tx_inner = tx_for_load.clone();
            let pdf_path = target_for_load.clone();
            let _ = window.with_webview(move |platform_webview| {
                let result: Result<(), String> = (|| unsafe {
                    let core = platform_webview
                        .controller()
                        .CoreWebView2()
                        .map_err(|e| format!("CoreWebView2 no disponible: {e}"))?;
                    let webview7: ICoreWebView2_7 = core
                        .cast()
                        .map_err(|e| format!("WebView2 no soporta ICoreWebView2_7 (PrintToPdf): {e}"))?;

                    let print_settings: Option<ICoreWebView2PrintSettings> = platform_webview
                        .environment()
                        .cast::<ICoreWebView2Environment6>()
                        .ok()
                        .and_then(|env6| env6.CreatePrintSettings().ok());
                    if let Some(ref ps) = print_settings {
                        let _ = ps.SetShouldPrintBackgrounds(true);
                        let _ = ps.SetShouldPrintHeaderAndFooter(false);
                    }

                    let mut wide: Vec<u16> = pdf_path
                        .to_string_lossy()
                        .encode_utf16()
                        .chain(std::iter::once(0))
                        .collect();

                    let tx_cb = tx_inner.clone();
                    let handler = PrintToPdfCompletedHandler::create(Box::new(
                        move |hr, is_successful| {
                            let res = if hr.is_ok() && is_successful {
                                Ok(())
                            } else {
                                Err(format!("PrintToPdf falló (hr={hr:?}, ok={is_successful})"))
                            };
                            if let Ok(mut guard) = tx_cb.lock() {
                                if let Some(sender) = guard.take() {
                                    let _ = sender.send(res);
                                }
                            }
                            Ok(())
                        },
                    ));

                    webview7
                        .PrintToPdf(
                            PCWSTR::from_raw(wide.as_mut_ptr()),
                            print_settings.as_ref(),
                            &handler,
                        )
                        .map_err(|e| format!("Error invocando PrintToPdf: {e}"))?;
                    Ok(())
                })();

                if let Err(err) = result {
                    if let Ok(mut guard) = tx_inner.lock() {
                        if let Some(sender) = guard.take() {
                            let _ = sender.send(Err(err));
                        }
                    }
                }
            });
        })
        .build();

    let worker = match worker_res {
        Ok(w) => w,
        Err(e) => {
            let _ = std::fs::remove_file(&tmp_html_path);
            return Err(format!("No se pudo inicializar el motor PDF nativo: {e}"));
        }
    };

    let pdf_res = tokio::time::timeout(std::time::Duration::from_secs(20), rx).await;
    let _ = worker.close();
    let _ = std::fs::remove_file(&tmp_html_path);

    match pdf_res {
        Ok(Ok(Ok(()))) => {
            let bytes_written = std::fs::metadata(target_path).map(|m| m.len()).unwrap_or(0);
            Ok(ExportResult {
                path: target_path.to_string_lossy().to_string(),
                format: "pdf".to_string(),
                bytes_written,
            })
        }
        Ok(Ok(Err(err))) => Err(err),
        Ok(Err(_)) => Err("Se interrumpió la generación del archivo PDF".into()),
        Err(_) => Err("Tiempo de espera agotado al generar el PDF".into()),
    }
}

#[cfg(not(target_os = "windows"))]
pub async fn export_pdf_direct(
    _app: &tauri::AppHandle,
    _title: &str,
    _html: &str,
    _target_path: &Path,
) -> Result<ExportResult, String> {
    Err("La exportación directa a PDF requiere WebView2 en Windows. Usa Imprimir / Guardar PDF.".into())
}

// ==================== UNIT TESTS ====================

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Read;

    fn sample_pm_json() -> Value {
        json!({
            "type": "doc",
            "content": [
                {
                    "type": "heading",
                    "attrs": { "level": 1, "textAlign": "left" },
                    "content": [{ "type": "text", "text": "Resumen del proyecto" }]
                },
                {
                    "type": "paragraph",
                    "attrs": { "lineHeight": "1.5", "spaceBefore": 6, "spaceAfter": 8 },
                    "content": [
                        { "type": "text", "text": "Texto " },
                        { "type": "text", "text": "en negrita", "marks": [{ "type": "bold" }] },
                        { "type": "text", "text": " con " },
                        { "type": "text", "text": "enlace", "marks": [{ "type": "link", "attrs": { "href": "https://minerva.local" } }] }
                    ]
                },
                {
                    "type": "taskList",
                    "content": [
                        {
                            "type": "taskItem",
                            "attrs": { "checked": true },
                            "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Exportar DOCX" }] }]
                        },
                        {
                            "type": "taskItem",
                            "attrs": { "checked": false },
                            "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Exportar ODT" }] }]
                        }
                    ]
                },
                {
                    "type": "table",
                    "content": [
                        {
                            "type": "tableRow",
                            "content": [
                                { "type": "tableHeader", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Formato" }] }] },
                                { "type": "tableHeader", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Estado" }] }] }
                            ]
                        },
                        {
                            "type": "tableRow",
                            "content": [
                                { "type": "tableCell", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "DOCX" }] }] },
                                { "type": "tableCell", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Listo" }] }] }
                            ]
                        }
                    ]
                }
            ]
        })
    }

    #[test]
    fn test_txt_and_markdown_export() {
        let doc = doc_from_prosemirror_json("Acta de reunión", &sample_pm_json());
        let txt = render_txt(&doc);
        assert!(txt.contains("Acta de reunión"));
        assert!(txt.contains("[x] Exportar DOCX"));
        assert!(txt.contains("[ ] Exportar ODT"));
        assert!(txt.contains("| Formato | Estado |"));

        let md = render_markdown(&doc);
        assert!(md.contains("# Acta de reunión"));
        assert!(md.contains("**en negrita**"));
        assert!(md.contains("[enlace](https://minerva.local)"));
        assert!(md.contains("- [x] Exportar DOCX"));
        assert!(md.contains("| Formato | Estado |"));
    }

    #[test]
    fn test_docx_and_odt_zip_structure() {
        let doc = doc_from_prosemirror_json("Informe Minerva", &sample_pm_json());

        let docx_bytes = render_docx(&doc).unwrap();
        let mut docx_zip = zip::ZipArchive::new(Cursor::new(docx_bytes)).unwrap();
        let mut doc_xml = String::new();
        docx_zip
            .by_name("word/document.xml")
            .unwrap()
            .read_to_string(&mut doc_xml)
            .unwrap();
        assert!(doc_xml.contains("Informe Minerva"));
        assert!(doc_xml.contains("en negrita"));
        assert!(doc_xml.contains("<w:tbl>"));
        assert!(doc_xml.contains("w:hyperlink"));

        let odt_bytes = render_odt(&doc).unwrap();
        let mut odt_zip = zip::ZipArchive::new(Cursor::new(odt_bytes)).unwrap();
        // Verify first entry is uncompressed mimetype
        {
            let first = odt_zip.by_index(0).unwrap();
            assert_eq!(first.name(), "mimetype");
            assert_eq!(first.compression(), CompressionMethod::Stored);
        }
        let mut content_xml = String::new();
        odt_zip
            .by_name("content.xml")
            .unwrap()
            .read_to_string(&mut content_xml)
            .unwrap();
        assert!(content_xml.contains("Informe Minerva"));
        assert!(content_xml.contains("https://minerva.local"));
        assert!(content_xml.contains("<table:table"));
    }

    #[test]
    fn test_smart_chip_label_is_exported_from_both_sources() {
        let json = json!({
            "type": "doc",
            "content": [{
                "type": "paragraph",
                "content": [
                    { "type": "text", "text": "Entrega: " },
                    { "type": "smartChip", "attrs": { "chipType": "date", "label": "24 dic 2026" } },
                    { "type": "text", "text": " sin falta" }
                ]
            }]
        });
        let html = "<p>Entrega: <span class=\"minerva-smart-chip chip-date\" data-chip-type=\"date\" data-chip-label=\"24 dic 2026\">24 dic 2026</span> sin falta</p>";
        for doc in [doc_from_prosemirror_json("N", &json), doc_from_html("N", html)] {
            assert!(render_txt(&doc).contains("Entrega: 24 dic 2026 sin falta"));
            assert!(render_markdown(&doc).contains("Entrega: 24 dic 2026 sin falta"));
        }
    }

    #[test]
    fn test_sanitize_and_unique_path() {
        assert_eq!(sanitize_filename("Acta: 2026/12?"), "Acta_ 2026_12_");
        let tmp = std::env::temp_dir().join(format!("minerva-exp-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        let p1 = resolve_unique_path(&tmp, "Nota", "md");
        std::fs::write(&p1, b"a").unwrap();
        let p2 = resolve_unique_path(&tmp, "Nota", "md");
        assert!(p2.file_name().unwrap().to_string_lossy().contains("Nota-2.md"));
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
