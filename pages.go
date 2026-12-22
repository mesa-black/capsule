package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"html"
	"net/http"
	"strings"
)

// What a link shows when pasted in a chat: messaging apps read the page's
// title, description and image, never its script. So the server writes them,
// for the kind of link (the home page, a capsule, a tracking link) and the
// language asked for. None of it depends on the capsule: a preview says that
// a capsule is waiting, never anything about it.

var langs = []string{"en", "fr", "es"}

type pageKind int

const (
	pageHome pageKind = iota
	pageCapsule
	pageReceipt
)

var pageNames = map[pageKind]string{pageHome: "home", pageCapsule: "capsule", pageReceipt: "receipt"}

// title, description, image, image description; per language, in langs order.
var pageText = map[pageKind][4][3]string{
	pageHome: {
		{"Capsule — No app. No account. One read.", "Capsule — Sans appli. Sans compte. Une lecture.", "Capsule — Sin app. Sin cuenta. Una lectura."},
		{"Send a password or a private note through any chat or e-mail. The link opens once, then the secret is gone. No app, no account.",
			"Envoyez un mot de passe ou une note privée par n'importe quelle messagerie ou e-mail. Le lien s'ouvre une fois, puis le secret disparaît. Sans appli, sans compte.",
			"Envía una contraseña o una nota privada por cualquier chat o correo. El enlace se abre una vez y luego el secreto desaparece. Sin app, sin cuenta."},
		{"og-home.jpg", "og-home.jpg", "og-home.jpg"},
		{"Capsule, over an art deco city at night.", "Capsule, au-dessus d'une ville art déco la nuit.", "Capsule, sobre una ciudad art déco de noche."},
	},
	pageCapsule: {
		{"A sealed capsule for you", "Une capsule scellée pour vous", "Una cápsula sellada para ti"},
		{"It opens only once, then it is gone for good. Open it when you are ready to read it.",
			"Elle ne s'ouvre qu'une fois, puis disparaît pour de bon. Ouvrez-la quand vous êtes prêt à la lire.",
			"Solo se abre una vez y luego desaparece para siempre. Ábrela cuando estés listo para leerla."},
		{"og-sealed.jpg", "og-sealed.jpg", "og-sealed.jpg"},
		{"A golden padlock beside the word Capsule.", "Un cadenas doré à côté du mot Capsule.", "Un candado dorado junto a la palabra Capsule."},
	},
	pageReceipt: {
		{"Your capsule's tracking link", "Le lien de suivi de votre capsule", "El enlace de seguimiento de tu cápsula"},
		{"Shows whether your capsule has been opened, and when. It cannot open it.",
			"Indique si votre capsule a été ouverte, et quand. Il ne permet pas de l'ouvrir.",
			"Indica si tu cápsula se ha abierto, y cuándo. No permite abrirla."},
		{"og-home.jpg", "og-home.jpg", "og-home.jpg"},
		{"Capsule, over an art deco city at night.", "Capsule, au-dessus d'une ville art déco la nuit.", "Capsule, sobre una ciudad art déco de noche."},
	},
}

// buildPages writes every variant of the page once, at start: nine fixed
// documents, so each can be sealed and checked byte for byte.
func buildPages(index []byte) map[string][]byte {
	en := pageText[pageHome]
	out := map[string][]byte{}
	for kind := range pageText {
		for i, lang := range langs {
			t := pageText[kind]
			p := index
			swap := func(old, new string) {
				if !bytes.Contains(p, []byte(old)) {
					panic("page: cannot find " + old)
				}
				p = bytes.Replace(p, []byte(old), []byte(new), 1)
			}
			swap(`<html lang="en">`, `<html lang="`+lang+`">`)
			swap(`<title>`+en[0][0]+`</title>`, `<title>`+html.EscapeString(t[0][i])+`</title>`)
			swap(`<meta name="description" content="`+en[1][0]+`">`, `<meta name="description" content="`+html.EscapeString(t[1][i])+`">`)
			swap(`<meta property="og:title" content="`+en[0][0]+`">`, `<meta property="og:title" content="`+html.EscapeString(t[0][i])+`">`)
			swap(`<meta property="og:description" content="`+en[1][0]+`">`, `<meta property="og:description" content="`+html.EscapeString(t[1][i])+`">`)
			swap(`<meta property="og:image:alt" content="`+en[3][0]+`">`, `<meta property="og:image:alt" content="`+html.EscapeString(t[3][i])+`">`)
			swap(`/assets/og-home.jpg"`, `/assets/`+t[2][i]+`?v=`+assetVersion("og-"+strings.TrimPrefix(t[2][i], "og-"))+`"`)
			swap("</head>", headExtra(kind, lang, t[1][i])+"</head>")
			out[pageNames[kind]+"."+lang] = p
		}
	}
	return out
}

func assetVersion(name string) string {
	b, err := webFS.ReadFile("web/assets/" + name)
	if err != nil {
		panic(err)
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:6])
}

// pickLang takes ?lang= first, as the script does, then the first language
// of Accept-Language that the page speaks, then English.
func pickLang(r *http.Request) string {
	if l := r.URL.Query().Get("lang"); l != "" {
		for _, x := range langs {
			if strings.HasPrefix(strings.ToLower(l), x) {
				return x
			}
		}
	}
	for _, part := range strings.Split(r.Header.Get("Accept-Language"), ",") {
		tag := strings.ToLower(strings.TrimSpace(strings.SplitN(part, ";", 2)[0]))
		for _, x := range langs {
			if tag == x || strings.HasPrefix(tag, x+"-") {
				return x
			}
		}
	}
	return "en"
}

const siteURL = "https://capsule.mesa.black"

var ogLocale = map[string]string{"en": "en_GB", "fr": "fr_FR", "es": "es_ES"}

// headExtra is what search engines read. Only the home page is meant to be
// found: it names its address and its versions in each language, and says
// what it is. A capsule or a tracking link is never indexed (X-Robots-Tag,
// robots.txt): it gets its locale and nothing that points at it.
func headExtra(kind pageKind, lang, desc string) string {
	var b strings.Builder
	b.WriteString(`<meta name="theme-color" content="#0a111d">` + "\n")
	b.WriteString(`<meta property="og:locale" content="` + ogLocale[lang] + `">` + "\n")
	if kind != pageHome {
		b.WriteString(`<meta name="robots" content="noindex, nofollow">` + "\n")
		return b.String()
	}
	self := siteURL + "/"
	if lang != "en" {
		self += "?lang=" + lang
	}
	b.WriteString(`<link rel="canonical" href="` + self + `">` + "\n")
	b.WriteString(`<meta property="og:url" content="` + self + `">` + "\n")
	for _, l := range langs {
		href := siteURL + "/"
		if l != "en" {
			href += "?lang=" + l
		}
		b.WriteString(`<link rel="alternate" hreflang="` + l + `" href="` + href + `">` + "\n")
	}
	b.WriteString(`<link rel="alternate" hreflang="x-default" href="` + siteURL + `/">` + "\n")
	// A data block, never run: the security policy does not apply to it.
	ld := map[string]any{
		"@context":            "https://schema.org",
		"@type":               "WebApplication",
		"name":                "Capsule",
		"url":                 self,
		"description":         desc,
		"inLanguage":          lang,
		"applicationCategory": "SecurityApplication",
		"operatingSystem":     "Any (web browser)",
		"isAccessibleForFree": true,
		"offers":              map[string]any{"@type": "Offer", "price": "0", "priceCurrency": "EUR"},
		"license":             "https://www.gnu.org/licenses/agpl-3.0.html",
		"codeRepository":      "https://github.com/mesa-black/capsule",
		"image":               siteURL + "/assets/og-home.jpg",
		"publisher":           map[string]any{"@type": "Organization", "name": "BlackMesa", "url": "https://mesa.black"},
	}
	j, err := json.Marshal(ld)
	if err != nil {
		panic(err)
	}
	b.WriteString(`<script type="application/ld+json">` + string(j) + `</script>` + "\n")
	return b.String()
}

const robotsTxt = `User-agent: *
Allow: /$
Allow: /assets/
Disallow: /c/
Disallow: /r/
Disallow: /api/

Sitemap: ` + siteURL + `/sitemap.xml
`

func sitemapXML() []byte {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	b.WriteString(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">` + "\n")
	for _, l := range langs {
		loc := siteURL + "/"
		if l != "en" {
			loc += "?lang=" + l
		}
		b.WriteString("  <url>\n    <loc>" + html.EscapeString(loc) + "</loc>\n")
		for _, a := range langs {
			href := siteURL + "/"
			if a != "en" {
				href += "?lang=" + a
			}
			b.WriteString(`    <xhtml:link rel="alternate" hreflang="` + a + `" href="` + html.EscapeString(href) + `"/>` + "\n")
		}
		b.WriteString("  </url>\n")
	}
	b.WriteString("</urlset>\n")
	return []byte(b.String())
}

func (s *server) robots(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=86400")
	_, _ = w.Write([]byte(robotsTxt))
}

func (s *server) sitemap(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/xml; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=86400")
	_, _ = w.Write(sitemapXML())
}
