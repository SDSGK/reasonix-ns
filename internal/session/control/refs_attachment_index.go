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
	for i := 0; i < len(name); i++ {
		c := name[i]
		ok := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-'
		if !ok {
			return false
		}
	}
	return true
}
