//! `#tags` in the text of a note. Same rule as `extractTagsFromText` in `src/utils/noteSummary.ts`;
//! both are checked against `src/utils/tags.fixtures.json`.

const MAX_TAG_CHARS: usize = 32;

pub fn extract_tags(text: &str) -> Vec<String> {
    let mut tags: Vec<String> = Vec::new();
    let mut chars = text.chars().peekable();
    let mut can_start = true;
    while let Some(c) = chars.next() {
        if c != '#' || !can_start {
            can_start = c.is_whitespace() || c == '(';
            continue;
        }
        can_start = false;
        let mut tag = String::new();
        let mut len = 0;
        while let Some(&next) = chars.peek() {
            if len == MAX_TAG_CHARS || !(next.is_alphanumeric() || next == '_' || next == '-') {
                break;
            }
            tag.push(next);
            len += 1;
            chars.next();
        }
        // "#fff" and "#2563eb" are colours
        let is_colour = matches!(len, 3 | 6) && tag.chars().all(|c| c.is_ascii_hexdigit());
        if len < 2 || is_colour {
            continue;
        }
        let tag = tag.to_lowercase();
        if !tags.contains(&tag) {
            tags.push(tag);
        }
    }
    tags
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_shared_fixtures() {
        #[derive(serde::Deserialize)]
        struct Case {
            text: String,
            tags: Vec<String>,
        }
        let cases: Vec<Case> =
            serde_json::from_str(include_str!("../../../src/utils/tags.fixtures.json")).unwrap();
        for case in cases {
            assert_eq!(extract_tags(&case.text), case.tags, "{}", case.text);
        }
    }
}
