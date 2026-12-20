use std::collections::HashMap;
use std::io::{Cursor, Read};
use std::path::Path;

use base64::Engine;
use quick_xml::events::Event;
use quick_xml::Reader;

use crate::db::models::ImportedDocument;
use crate::export::{decode_html_entities, escape_xml};

pub fn import_document_from_path(path: &Path) -> Result<ImportedDocument, String> {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let fallback_title = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Nota importada")
        .to_string();

    let bytes =
        std::fs::read(path).map_err(|e| format!("No se pudo leer el archivo seleccionado: {e}"))?;

    match ext.as_str() {
        "txt" => {
            let text = String::from_utf8_lossy(&bytes).to_string();
            Ok(import_txt(&fallback_title, &text))
        }
        "md" | "markdown" => {
            let text = String::from_utf8_lossy(&bytes).to_string();
            Ok(import_markdown(&fallback_title, &text))
        }
        "html" | "htm" => {
            let text = String::from_utf8_lossy(&bytes).to_string();
            Ok(import_html(&fallback_title, &text))
        }
        "docx" => import_docx(&fallback_title, &bytes),
        _ => Err(format!(
            "Formato no soportado para importar: .{ext}. Usa .txt, .md, .html o .docx."
        )),
    }
}

pub fn import_txt(fallback_title: &str, text: &str) -> ImportedDocument {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut html = String::new();
    for para in normalized.split("\n\n") {
        let trimmed = para.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lines: Vec<String> = trimmed.lines().map(escape_xml).collect();
        html.push_str(&format!("<p>{}</p>", lines.join("<br>")));
    }
    if html.is_empty() {
        html.push_str("<p></p>");
    }
    ImportedDocument {
        title: fallback_title.to_string(),
        content_html: html,
        content_plain: normalized.trim().to_string(),
        source_format: "txt".to_string(),
    }
}

pub fn import_html(fallback_title: &str, raw_html: &str) -> ImportedDocument {
    let lower = raw_html.to_ascii_lowercase();
    let mut title = fallback_title.to_string();
    if let (Some(s), Some(e)) = (lower.find("<title>"), lower.find("</title>")) {
        if e > s + 7 {
            let extracted = decode_html_entities(raw_html[s + 7..e].trim());
            if !extracted.trim().is_empty() {
                title = extracted.trim().to_string();
            }
        }
    }

    let body = if let Some(b_start) = lower.find("<body") {
        if let Some(gt) = lower[b_start..].find('>') {
            let content_start = b_start + gt + 1;
            let content_end = lower[content_start..]
                .find("</body>")
                .map(|rel| content_start + rel)
                .unwrap_or(raw_html.len());
            &raw_html[content_start..content_end]
        } else {
            raw_html
        }
    } else {
        raw_html
    };

    let cleaned = strip_tag_blocks(body, "script");
    let cleaned = strip_tag_blocks(&cleaned, "style");
    let plain = strip_all_tags(&cleaned);

    ImportedDocument {
        title,
        content_html: if cleaned.trim().is_empty() {
            "<p></p>".to_string()
        } else {
            cleaned.trim().to_string()
        },
        content_plain: plain,
        source_format: "html".to_string(),
    }
}

fn strip_tag_blocks(input: &str, tag: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let lower = input.to_ascii_lowercase();
    let open_pat = format!("<{tag}");
    let close_pat = format!("</{tag}>");
    let mut i = 0;
    while i < input.len() {
        if let Some(rel) = lower[i..].find(&open_pat) {
            out.push_str(&input[i..i + rel]);
            let after_open = i + rel + open_pat.len();
            if let Some(end_rel) = lower[after_open..].find(&close_pat) {
                i = after_open + end_rel + close_pat.len();
            } else {
                break;
            }
        } else {
            out.push_str(&input[i..]);
            break;
        }
    }
    out
}

pub fn strip_all_tags(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    for ch in html.chars() {
        match ch {
            '<' => {
                in_tag = true;
                if !out.ends_with(' ') && !out.is_empty() {
                    out.push(' ');
                }
            }
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    decode_html_entities(&out)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

// ==================== MARKDOWN -> TIPTAP HTML ====================

pub fn import_markdown(fallback_title: &str, md: &str) -> ImportedDocument {
    let normalized = md.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = normalized.lines().collect();
    let mut i = 0;
    let mut html = String::new();
    let mut extracted_title: Option<String> = None;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();

        if trimmed.is_empty() {
            i += 1;
            continue;
        }

        // Fenced code block
        if trimmed.starts_with("```") {
            let lang = trimmed.trim_start_matches('`').trim();
            i += 1;
            let mut code_lines = Vec::new();
            while i < lines.len() && !lines[i].trim().starts_with("```") {
                code_lines.push(lines[i]);
                i += 1;
            }
            if i < lines.len() {
                i += 1;
            }
            let cls = if lang.is_empty() {
                String::new()
            } else {
                format!(" class=\"language-{}\"", escape_xml(lang))
            };
            html.push_str(&format!(
                "<pre><code{cls}>{}</code></pre>",
                escape_xml(&code_lines.join("\n"))
            ));
            continue;
        }

        // Horizontal rule
        if trimmed == "---" || trimmed == "***" || trimmed == "___" {
            html.push_str("<hr>");
            i += 1;
            continue;
        }

        // Headings
        if let Some(rest) = trimmed.strip_prefix("### ") {
            html.push_str(&format!("<h3>{}</h3>", md_inline_to_html(rest)));
            i += 1;
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("## ") {
            html.push_str(&format!("<h2>{}</h2>", md_inline_to_html(rest)));
            i += 1;
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("# ") {
            if extracted_title.is_none() {
                extracted_title = Some(rest.trim().to_string());
            }
            html.push_str(&format!("<h1>{}</h1>", md_inline_to_html(rest)));
            i += 1;
            continue;
        }

        // GFM Table
        if trimmed.starts_with('|')
            && i + 1 < lines.len()
            && lines[i + 1].trim().starts_with('|')
            && lines[i + 1].contains("---")
        {
            let header_cells = split_md_table_row(trimmed);
            i += 2; // skip header & separator
            html.push_str("<table><tbody><tr>");
            for cell in header_cells {
                html.push_str(&format!("<th><p>{}</p></th>", md_inline_to_html(&cell)));
            }
            html.push_str("</tr>");
            while i < lines.len() && lines[i].trim().starts_with('|') {
                let row_cells = split_md_table_row(lines[i].trim());
                html.push_str("<tr>");
                for cell in row_cells {
                    html.push_str(&format!("<td><p>{}</p></td>", md_inline_to_html(&cell)));
                }
                html.push_str("</tr>");
                i += 1;
            }
            html.push_str("</tbody></table>");
            continue;
        }

        // Blockquote
        if trimmed.starts_with("> ") || trimmed == ">" {
            let mut q_lines = Vec::new();
            while i < lines.len() {
                let t = lines[i].trim();
                if let Some(rest) = t.strip_prefix("> ") {
                    q_lines.push(md_inline_to_html(rest));
                    i += 1;
                } else if t == ">" {
                    q_lines.push(String::new());
                    i += 1;
                } else {
                    break;
                }
            }
            html.push_str(&format!(
                "<blockquote><p>{}</p></blockquote>",
                q_lines.join("<br>")
            ));
            continue;
        }

        // Task list
        if trimmed.starts_with("- [ ] ")
            || trimmed.starts_with("- [x] ")
            || trimmed.starts_with("- [X] ")
        {
            html.push_str("<ul data-type=\"taskList\">");
            while i < lines.len() {
                let t = lines[i].trim();
                let (checked, rest) = if let Some(r) = t.strip_prefix("- [x] ").or_else(|| t.strip_prefix("- [X] ")) {
                    (true, r)
                } else if let Some(r) = t.strip_prefix("- [ ] ") {
                    (false, r)
                } else {
                    break;
                };
                let chk_attr = if checked { " checked=\"checked\"" } else { "" };
                html.push_str(&format!(
                    "<li data-checked=\"{checked}\" data-type=\"taskItem\"><label><input type=\"checkbox\"{chk_attr}><span></span></label><div><p>{}</p></div></li>",
                    md_inline_to_html(rest)
                ));
                i += 1;
            }
            html.push_str("</ul>");
            continue;
        }

        // Unordered list
        if trimmed.starts_with("- ") || trimmed.starts_with("* ") || trimmed.starts_with("• ") {
            html.push_str("<ul>");
            while i < lines.len() {
                let t = lines[i].trim();
                let rest = t
                    .strip_prefix("- ")
                    .or_else(|| t.strip_prefix("* "))
                    .or_else(|| t.strip_prefix("• "));
                if let Some(r) = rest {
                    html.push_str(&format!("<li><p>{}</p></li>", md_inline_to_html(r)));
                    i += 1;
                } else {
                    break;
                }
            }
            html.push_str("</ul>");
            continue;
        }

        // Ordered list
        if is_ordered_list_line(trimmed).is_some() {
            html.push_str("<ol>");
            while i < lines.len() {
                if let Some(r) = is_ordered_list_line(lines[i].trim()) {
                    html.push_str(&format!("<li><p>{}</p></li>", md_inline_to_html(r)));
                    i += 1;
                } else {
                    break;
                }
            }
            html.push_str("</ol>");
            continue;
        }

        // Paragraph
        let mut p_lines = Vec::new();
        while i < lines.len() {
            let t = lines[i].trim();
            if t.is_empty()
                || t.starts_with('#')
                || t.starts_with("```")
                || t.starts_with("> ")
                || t.starts_with("- ")
                || t.starts_with("* ")
                || t.starts_with('|')
                || is_ordered_list_line(t).is_some()
            {
                break;
            }
            p_lines.push(md_inline_to_html(t));
            i += 1;
        }
        html.push_str(&format!("<p>{}</p>", p_lines.join("<br>")));
    }

    if html.is_empty() {
        html.push_str("<p></p>");
    }

    let plain = strip_all_tags(&html);
    ImportedDocument {
        title: extracted_title.unwrap_or_else(|| fallback_title.to_string()),
        content_html: html,
        content_plain: plain,
        source_format: "md".to_string(),
    }
}

fn is_ordered_list_line(s: &str) -> Option<&str> {
    let digits_end = s.find(|c: char| !c.is_ascii_digit())?;
    if digits_end == 0 {
        return None;
    }
    let rest = &s[digits_end..];
    rest.strip_prefix(". ").or_else(|| rest.strip_prefix(") "))
}

fn split_md_table_row(line: &str) -> Vec<String> {
    let trimmed = line.trim().trim_matches('|');
    trimmed.split('|').map(|s| s.trim().to_string()).collect()
}

fn md_inline_to_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0;

    while i < input.len() {
        // Inline image ![alt](src)
        if bytes[i] == b'!' && input[i..].starts_with("![") {
            if let Some(close_br) = input[i + 2..].find("](") {
                let alt = &input[i + 2..i + 2 + close_br];
                let after = &input[i + 2 + close_br + 2..];
                if let Some(close_p) = after.find(')') {
                    let src = &after[..close_p];
                    out.push_str(&format!(
                        "<img src=\"{}\" alt=\"{}\" />",
                        escape_xml(src),
                        escape_xml(alt)
                    ));
                    i = i + 2 + close_br + 2 + close_p + 1;
                    continue;
                }
            }
        }
        // Link [text](url)
        if bytes[i] == b'[' {
            if let Some(close_br) = input[i + 1..].find("](") {
                let text = &input[i + 1..i + 1 + close_br];
                let after = &input[i + 1 + close_br + 2..];
                if let Some(close_p) = after.find(')') {
                    let url = &after[..close_p];
                    out.push_str(&format!(
                        "<a href=\"{}\">{}</a>",
                        escape_xml(url),
                        md_inline_to_html(text)
                    ));
                    i = i + 1 + close_br + 2 + close_p + 1;
                    continue;
                }
            }
        }
        // Inline code `...`
        if bytes[i] == b'`' {
            if let Some(end) = input[i + 1..].find('`') {
                let code = &input[i + 1..i + 1 + end];
                out.push_str(&format!("<code>{}</code>", escape_xml(code)));
                i = i + 1 + end + 1;
                continue;
            }
        }
        // Bold **...**
        if input[i..].starts_with("**") {
            if let Some(end) = input[i + 2..].find("**") {
                let inner = &input[i + 2..i + 2 + end];
                out.push_str(&format!("<strong>{}</strong>", md_inline_to_html(inner)));
                i = i + 2 + end + 2;
                continue;
            }
        }
        // Strike ~~...~~
        if input[i..].starts_with("~~") {
            if let Some(end) = input[i + 2..].find("~~") {
                let inner = &input[i + 2..i + 2 + end];
                out.push_str(&format!("<s>{}</s>", md_inline_to_html(inner)));
                i = i + 2 + end + 2;
                continue;
            }
        }
        // Highlight ==...==
        if input[i..].starts_with("==") {
            if let Some(end) = input[i + 2..].find("==") {
                let inner = &input[i + 2..i + 2 + end];
                out.push_str(&format!(
                    "<mark data-color=\"#FEF08A\" style=\"background-color: #FEF08A\">{}</mark>",
                    md_inline_to_html(inner)
                ));
                i = i + 2 + end + 2;
                continue;
            }
        }
        // Italic *...*
        if bytes[i] == b'*' {
            if let Some(end) = input[i + 1..].find('*') {
                if end > 0 {
                    let inner = &input[i + 1..i + 1 + end];
                    out.push_str(&format!("<em>{}</em>", md_inline_to_html(inner)));
                    i = i + 1 + end + 1;
                    continue;
                }
            }
        }

        let ch = input[i..].chars().next().unwrap();
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(ch),
        }
        i += ch.len_utf8();
    }
    out
}

// ==================== DOCX -> TIPTAP HTML ====================

pub fn import_docx(fallback_title: &str, bytes: &[u8]) -> Result<ImportedDocument, String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("El archivo .docx no es un ZIP válido: {e}"))?;

    let mut document_xml = String::new();
    zip.by_name("word/document.xml")
        .map_err(|_| "El archivo .docx no contiene word/document.xml".to_string())?
        .read_to_string(&mut document_xml)
        .map_err(|e| format!("Error leyendo word/document.xml: {e}"))?;

    // Parse relationships for hyperlinks and images
    let mut rels: HashMap<String, (String, String)> = HashMap::new(); // rId -> (type, target)
    if let Ok(mut rel_file) = zip.by_name("word/_rels/document.xml.rels") {
        let mut rel_xml = String::new();
        if rel_file.read_to_string(&mut rel_xml).is_ok() {
            let mut reader = Reader::from_str(&rel_xml);
            let mut buf = Vec::new();
            loop {
                match reader.read_event_into(&mut buf) {
                    Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                        if e.name().as_ref().ends_with(b"Relationship") {
                            let mut id = String::new();
                            let mut rtype = String::new();
                            let mut target = String::new();
                            for a in e.attributes().flatten() {
                                let k = String::from_utf8_lossy(a.key.as_ref());
                                let v = a.unescape_value().unwrap_or_default().to_string();
                                match k.as_ref() {
                                    "Id" => id = v,
                                    "Type" => rtype = v,
                                    "Target" => target = v,
                                    _ => {}
                                }
                            }
                            if !id.is_empty() {
                                rels.insert(id, (rtype, target));
                            }
                        }
                    }
                    Ok(Event::Eof) | Err(_) => break,
                    _ => {}
                }
                buf.clear();
            }
        }
    }

    // Load embedded media as base64 data URIs
    let mut media_data_uris: HashMap<String, String> = HashMap::new();
    for (rid, (rtype, target)) in &rels {
        if rtype.contains("image") {
            let zip_path = if target.starts_with("word/") {
                target.clone()
            } else {
                format!("word/{}", target.trim_start_matches('/'))
            };
            if let Ok(mut mf) = zip.by_name(&zip_path) {
                let mut img_bytes = Vec::new();
                if mf.read_to_end(&mut img_bytes).is_ok() {
                    let ext = target.rsplit('.').next().unwrap_or("png").to_ascii_lowercase();
                    let mime = match ext.as_str() {
                        "jpg" | "jpeg" => "image/jpeg",
                        "gif" => "image/gif",
                        "webp" => "image/webp",
                        "bmp" => "image/bmp",
                        _ => "image/png",
                    };
                    let b64 = base64::engine::general_purpose::STANDARD.encode(&img_bytes);
                    media_data_uris.insert(rid.clone(), format!("data:{mime};base64,{b64}"));
                }
            }
        }
    }

    let (html, detected_title) = parse_docx_document_xml(&document_xml, &rels, &media_data_uris)?;
    let plain = strip_all_tags(&html);

    Ok(ImportedDocument {
        title: detected_title.unwrap_or_else(|| fallback_title.to_string()),
        content_html: if html.trim().is_empty() {
            "<p></p>".to_string()
        } else {
            html
        },
        content_plain: plain,
        source_format: "docx".to_string(),
    })
}

fn local_name(name: &[u8]) -> &[u8] {
    name.rsplit(|b| *b == b':').next().unwrap_or(name)
}

fn get_attr(e: &quick_xml::events::BytesStart<'_>, wanted: &str) -> Option<String> {
    for a in e.attributes().flatten() {
        let key = local_name(a.key.as_ref());
        if key == wanted.as_bytes() {
            return a.unescape_value().ok().map(|v| v.to_string());
        }
    }
    None
}

fn parse_docx_document_xml(
    xml: &str,
    rels: &HashMap<String, (String, String)>,
    media: &HashMap<String, String>,
) -> Result<(String, Option<String>), String> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut html = String::new();
    let mut detected_title: Option<String> = None;

    let mut in_p = false;
    let mut p_style = String::new();
    let mut p_align: Option<String> = None;
    let mut p_is_list = false;
    let mut p_list_num_id = String::new();
    let mut p_buf = String::new();
    let mut p_plain = String::new();

    let mut in_r = false;
    let mut r_bold = false;
    let mut r_italic = false;
    let mut r_underline = false;
    let mut r_strike = false;
    let mut r_sup = false;
    let mut r_sub = false;
    let mut r_color: Option<String> = None;
    let mut r_fill: Option<String> = None;
    let mut in_t = false;
    let mut active_hyperlink: Option<String> = None;

    let mut in_tbl = false;
    let mut tbl_row_idx = 0usize;
    let mut open_list_tag: Option<&'static str> = None;

    let close_list = |open_list: &mut Option<&'static str>, out: &mut String| {
        if let Some(tag) = open_list.take() {
            out.push_str(&format!("</{tag}>"));
        }
    };

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let qname = e.name();
                let lname = local_name(qname.as_ref());
                match lname {
                    b"tbl" => {
                        close_list(&mut open_list_tag, &mut html);
                        in_tbl = true;
                        tbl_row_idx = 0;
                        html.push_str("<table><tbody>");
                    }
                    b"tr" => {
                        html.push_str("<tr>");
                    }
                    b"tc" => {
                        html.push_str(if tbl_row_idx == 0 { "<th>" } else { "<td>" });
                    }
                    b"p" => {
                        in_p = true;
                        p_style.clear();
                        p_align = None;
                        p_is_list = false;
                        p_list_num_id.clear();
                        p_buf.clear();
                        p_plain.clear();
                    }
                    b"hyperlink" => {
                        if let Some(rid) = get_attr(&e, "id") {
                            if let Some((_, target)) = rels.get(&rid) {
                                active_hyperlink = Some(target.clone());
                            }
                        }
                    }
                    b"r" => {
                        in_r = true;
                        r_bold = false;
                        r_italic = false;
                        r_underline = false;
                        r_strike = false;
                        r_sup = false;
                        r_sub = false;
                        r_color = None;
                        r_fill = None;
                    }
                    b"t" => {
                        in_t = true;
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let qname = e.name();
                let lname = local_name(qname.as_ref());
                match lname {
                    b"pStyle" if in_p => {
                        if let Some(v) = get_attr(&e, "val") {
                            p_style = v;
                        }
                    }
                    b"jc" if in_p => {
                        if let Some(v) = get_attr(&e, "val") {
                            p_align = Some(match v.as_str() {
                                "center" => "center".into(),
                                "right" => "right".into(),
                                "both" => "justify".into(),
                                _ => "left".into(),
                            });
                        }
                    }
                    b"numId" if in_p => {
                        if let Some(v) = get_attr(&e, "val") {
                            if v != "0" {
                                p_is_list = true;
                                p_list_num_id = v;
                            }
                        }
                    }
                    b"b" if in_r => {
                        r_bold = get_attr(&e, "val").as_deref() != Some("0");
                    }
                    b"i" if in_r => {
                        r_italic = get_attr(&e, "val").as_deref() != Some("0");
                    }
                    b"u" if in_r => {
                        r_underline = get_attr(&e, "val").as_deref() != Some("none");
                    }
                    b"strike" if in_r => {
                        r_strike = get_attr(&e, "val").as_deref() != Some("0");
                    }
                    b"vertAlign" if in_r => match get_attr(&e, "val").as_deref() {
                        Some("superscript") => r_sup = true,
                        Some("subscript") => r_sub = true,
                        _ => {}
                    },
                    b"color" if in_r => {
                        if let Some(v) = get_attr(&e, "val") {
                            if v.len() == 6 && v.chars().all(|c| c.is_ascii_hexdigit()) {
                                r_color = Some(format!("#{v}"));
                            }
                        }
                    }
                    b"shd" if in_r => {
                        if let Some(v) = get_attr(&e, "fill") {
                            if v.len() == 6
                                && v.chars().all(|c| c.is_ascii_hexdigit())
                                && !v.eq_ignore_ascii_case("FFFFFF")
                                && !v.eq_ignore_ascii_case("auto")
                            {
                                r_fill = Some(format!("#{v}"));
                            }
                        }
                    }
                    b"br" if in_r => {
                        p_buf.push_str("<br>");
                    }
                    b"blip" if in_p => {
                        if let Some(rid) = get_attr(&e, "embed") {
                            if let Some(data_uri) = media.get(&rid) {
                                p_buf.push_str(&format!("<img src=\"{data_uri}\" alt=\"Imagen\" />"));
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Text(e)) if in_t && in_r && in_p => {
                if let Ok(raw) = e.unescape() {
                    let txt = raw.to_string();
                    p_plain.push_str(&txt);
                    let mut chunk = escape_xml(&txt);
                    if let Some(ref c) = r_color {
                        if active_hyperlink.is_none() {
                            chunk = format!("<span style=\"color: {c}\">{chunk}</span>");
                        }
                    }
                    if let Some(ref hl) = r_fill {
                        chunk = format!(
                            "<mark data-color=\"{hl}\" style=\"background-color: {hl}\">{chunk}</mark>"
                        );
                    }
                    if r_bold {
                        chunk = format!("<strong>{chunk}</strong>");
                    }
                    if r_italic {
                        chunk = format!("<em>{chunk}</em>");
                    }
                    if r_underline && active_hyperlink.is_none() {
                        chunk = format!("<u>{chunk}</u>");
                    }
                    if r_strike {
                        chunk = format!("<s>{chunk}</s>");
                    }
                    if r_sup {
                        chunk = format!("<sup>{chunk}</sup>");
                    }
                    if r_sub {
                        chunk = format!("<sub>{chunk}</sub>");
                    }
                    if let Some(ref url) = active_hyperlink {
                        chunk = format!("<a href=\"{}\">{chunk}</a>", escape_xml(url));
                    }
                    p_buf.push_str(&chunk);
                }
            }
            Ok(Event::End(e)) => {
                let qname = e.name();
                let lname = local_name(qname.as_ref());
                match lname {
                    b"t" => in_t = false,
                    b"r" => in_r = false,
                    b"hyperlink" => active_hyperlink = None,
                    b"p" => {
                        in_p = false;
                        let style_low = p_style.to_ascii_lowercase();
                        let align_attr = p_align
                            .as_deref()
                            .filter(|a| *a != "left")
                            .map(|a| format!(" style=\"text-align: {a}\""))
                            .unwrap_or_default();

                        if style_low == "title" && detected_title.is_none() && !p_plain.trim().is_empty() {
                            detected_title = Some(p_plain.trim().to_string());
                        } else if p_is_list && !in_tbl {
                            let desired = if p_list_num_id == "2" { "ol" } else { "ul" };
                            if open_list_tag != Some(desired) {
                                close_list(&mut open_list_tag, &mut html);
                                html.push_str(&format!("<{desired}>"));
                                open_list_tag = Some(desired);
                            }
                            html.push_str(&format!("<li><p{align_attr}>{p_buf}</p></li>"));
                        } else {
                            if !in_tbl {
                                close_list(&mut open_list_tag, &mut html);
                            }
                            if style_low.contains("heading1") || style_low == "title" {
                                if detected_title.is_none() && !p_plain.trim().is_empty() {
                                    detected_title = Some(p_plain.trim().to_string());
                                }
                                html.push_str(&format!("<h1{align_attr}>{p_buf}</h1>"));
                            } else if style_low.contains("heading2") {
                                html.push_str(&format!("<h2{align_attr}>{p_buf}</h2>"));
                            } else if style_low.contains("heading3") {
                                html.push_str(&format!("<h3{align_attr}>{p_buf}</h3>"));
                            } else if style_low.contains("quote") {
                                html.push_str(&format!(
                                    "<blockquote><p{align_attr}>{p_buf}</p></blockquote>"
                                ));
                            } else if style_low.contains("code") {
                                html.push_str(&format!(
                                    "<pre><code>{}</code></pre>",
                                    escape_xml(&p_plain)
                                ));
                            } else {
                                html.push_str(&format!("<p{align_attr}>{p_buf}</p>"));
                            }
                        }
                    }
                    b"tc" => {
                        html.push_str(if tbl_row_idx == 0 { "</th>" } else { "</td>" });
                    }
                    b"tr" => {
                        html.push_str("</tr>");
                        tbl_row_idx += 1;
                    }
                    b"tbl" => {
                        in_tbl = false;
                        html.push_str("</tbody></table>");
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("Error parseando XML del archivo .docx: {e}")),
            _ => {}
        }
        buf.clear();
    }

    close_list(&mut open_list_tag, &mut html);
    Ok((html, detected_title))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::export::{doc_from_html, render_docx};

    #[test]
    fn test_markdown_import_preserves_structure() {
        let md = "# Proyecto Minerva\n\nTexto **importante** con [enlace](https://example.com).\n\n- [x] Tarea hecha\n- [ ] Pendiente\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n";
        let imported = import_markdown("fallback", md);
        assert_eq!(imported.title, "Proyecto Minerva");
        assert!(imported.content_html.contains("<strong>importante</strong>"));
        assert!(imported.content_html.contains("<a href=\"https://example.com\">enlace</a>"));
        assert!(imported.content_html.contains("data-type=\"taskList\""));
        assert!(imported.content_html.contains("<table>"));
    }

    #[test]
    fn test_docx_export_and_import_roundtrip() {
        let html = "<h2>Sección clave</h2><p>Hola <strong>mundo</strong> con <em>estilo</em>.</p><table><tbody><tr><th><p>Col1</p></th><th><p>Col2</p></th></tr><tr><td><p>Val1</p></td><td><p>Val2</p></td></tr></tbody></table>";
        let doc = doc_from_html("Documento de Prueba", html);
        let bytes = render_docx(&doc).unwrap();
        let imported = import_docx("fallback", &bytes).unwrap();
        assert_eq!(imported.title, "Documento de Prueba");
        assert!(imported.content_html.contains("Sección clave"));
        assert!(imported.content_html.contains("<strong>mundo</strong>"));
        assert!(imported.content_html.contains("<table>"));
    }
}
