package control

import "strings"

// attachmentIndexToken rewrites an inline attachment placeholder token
// ("//YYYY-MM-DD-NNNNNN.ext/") to the attachment-store path it names. Tokens
// that do not have that shape are returned unchanged so ordinary prose and
// malformed placeholders stay literal.
func attachmentIndexToken(token string) string {
	if !strings.HasPrefix(token, "//") || !strings.HasSuffix(token, "/") {
		return token
	}
	name := token[2 : len(token)-1]
	if !isAttachmentIndexName(name) {
		return token
	}
	return attachmentsDir + "/" + name
}

func isAttachmentIndexName(name string) bool {
	if name == "" || len(name) > 128 || name[0] == '.' || strings.Contains(name, "..") {
		return false
	}
	for i := range len(name) {
		c := name[i]
		ok := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-'
		if !ok {
			return false
		}
	}
	return true
}

// refTokens is parseRefTokens plus any inline attachment placeholders that a
// whitespace token swallowed ("@//name/文字", "@//a/@//b/"). A placeholder only
// scans as the same "//name/" token standalone parsing already produces, so
// duplicates collapse and detectFileRef maps it to the attachment store.
func refTokens(line string) []string {
	toks := parseRefTokens(line)
	seen := make(map[string]bool, len(toks))
	for _, t := range toks {
		seen[t] = true
	}
	for _, t := range attachmentPlaceholderTokens(line) {
		if !seen[t] {
			seen[t] = true
			toks = append(toks, t)
		}
	}
	return toks
}

// attachmentPlaceholderTokens lists "@//name/" placeholders as "//name/"
// tokens wherever they sit inside a word; malformed names are skipped and the
// scan resumes after their "@//".
func attachmentPlaceholderTokens(line string) []string {
	var out []string
	for i := 0; i < len(line); {
		at := strings.Index(line[i:], "@//")
		if at < 0 {
			break
		}
		at += i
		end := strings.IndexByte(line[at+3:], '/')
		if end < 0 {
			break
		}
		end += at + 3
		if name := line[at+3 : end]; isAttachmentIndexName(name) {
			out = append(out, "//"+name+"/")
		}
		i = at + 3
	}
	return out
}
