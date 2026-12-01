// Markdown in messages. Everything is built from nodes (never innerHTML), so message text can't inject markup.
//   inline:  **bold**  *italic*  _italic_  ***both***  __bold__  ~~strike~~  `code`  [label](https://link)  and bare https:// links
//   lines:   # / ## / ### headings,  > quote,  - or * bullets,  1. numbers
//   escape:  \*not italic\*
// ``` code blocks are cut out earlier by richBlocks (code-share.js). @mentions are handled by mentionInline (mentions.js).

// One pass over a line. Groups: 1 escaped char, 2 `code`, 3+4 [label](url), 5 bare url, 6 ***both***, 7 **bold**,
// 8 __bold__, 9 ~~strike~~, 10 *italic*, 11 _italic_ (an underscore inside a word, like snake_case, is left alone).
const MD_INLINE =
	/\\([\\`*_~[\]()#>@|-])|`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]])|\*\*\*(?=\S)([^\n]*?\S)\*\*\*|\*\*(?=\S)([^\n]*?\S)\*\*|__(?=\S)([^\n]*?\S)__|~~(?=\S)([^\n]*?\S)~~|\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\*)|(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\p{L}\p{N}_])/gu;

// Cheap test so plain messages skip all of this.
const MD_QUICK = /[*_~`[\\]|https?:\/\/|^(?:#{1,3} |> |\s*(?:[-*+]|\d{1,3}[.)]) )/m;

export class MarkdownMethods {
	/* ---------- markdown ---------- */

	// Message text with markdown applied, line by line. (Name kept from before markdown: richBlocks calls it.)
	richInline(text) {
		text = String(text).replace(/\r\n?/g, "\n");
		if (!MD_QUICK.test(text)) return this.mentionInline(text);
		const f = document.createDocumentFragment();
		const el = this.el.bind(this);
		let textLine = false; // the last thing added was a plain line, so the next plain line needs a line break first
		for (const ln of text.split("\n")) {
			let m;
			let $b = null;
			if ((m = /^(#{1,3}) +(\S.*)$/.exec(ln))) {
				$b = el("div", { class: `am-md-h h${m[1].length}` }, this.mdInline(m[2]));
			} else if ((m = /^> (.*)$/.exec(ln))) {
				$b = el("div", { class: "am-md-bq" }, this.mdInline(m[1]));
			} else if ((m = /^( {0,6})([-*+]|\d{1,3}[.)]) +(\S.*)$/.exec(ln))) {
				const num = /\d/.test(m[2]);
				$b = el("div", { class: "am-md-li", style: `margin-left:${Math.min(3, m[1].length >> 1) * 16}px` }, el("span", { class: "mk", text: num ? m[2] : "•" }), el("span", { class: "tx" }, this.mdInline(m[3])));
			}
			if ($b) {
				f.append($b);
				textLine = false;
			} else {
				if (textLine) f.append("\n");
				f.append(this.mdInline(ln));
				textLine = true;
			}
		}
		return f;
	}

	// Inline markdown inside one line. The pieces between markdown still get their @mentions.
	// noLink: we are inside a link label, so links there stay plain text.
	mdInline(text, depth = 0, noLink = false) {
		if (depth > 4 || !MD_QUICK.test(text)) return this.mentionInline(text);
		const f = document.createDocumentFragment();
		const el = this.el.bind(this);
		const wrap = (tag, inner) => el(tag, {}, this.mdInline(inner, depth + 1, noLink));
		let last = 0;
		for (const m of text.matchAll(MD_INLINE)) {
			if (m.index > last) f.append(this.mentionInline(text.slice(last, m.index)));
			last = m.index + m[0].length;
			const [, esc, code, label, href, url, both, bold, bold2, strike, ital, ital2] = m;
			if (esc) f.append(esc);
			else if (code) f.append(el("code", { class: "am-md-c", text: code }));
			else if (label || url) {
				if (noLink) f.append(m[0]);
				else f.append(this.mdLink(label || url, href || url, depth));
			} else if (both) f.append(el("b", {}, wrap("i", both)));
			else if (bold || bold2) f.append(wrap("b", bold || bold2));
			else if (strike) f.append(wrap("s", strike));
			else f.append(wrap("i", ital || ital2));
		}
		if (last < text.length) f.append(this.mentionInline(text.slice(last)));
		return f;
	}

	// A link. A link with its own label ([text](url)) asks first, so the text can't hide where it goes.
	mdLink(label, url, depth) {
		const masked = label !== url;
		const $a = this.el("span", { class: "am-md-a" });
		$a.append(masked ? this.mdInline(label, depth + 1, true) : label);
		$a.onclick = (e) => {
			e.stopPropagation();
			this.openLink(url, masked);
		};
		return $a;
	}

	openLink(url, ask) {
		const go = () => {
			try {
				window.open(url, "_system");
			} catch {
				this.copy(url);
				this.flash("Couldn't open the link, copied it instead");
			}
		};
		if (!ask) return go();
		this.sheet(
			"Open this link?",
			this.el("div", { class: "am-invlink", text: url }),
			this.item("globe", "Open link", () => {
				this.closeSheet();
				go();
			}),
			this.item("copy", "Copy link", async () => {
				await this.copy(url);
				this.closeSheet();
				this.flash("Link copied");
			}),
			this.item("close", "Cancel", () => this.closeSheet()),
		);
	}

	// Markdown marks removed, for one-line previews (chat list, reply bar). Code fences are left for plainPreview.
	stripMarkdown(s) {
		return String(s || "")
			.replace(/^(?:#{1,3} +|> )/gm, "")
			.replace(/^( *)[-*+] +/gm, "$1• ")
			.replace(/\[([^\]\n]+)\]\(https?:\/\/[^\s)]+\)/g, "$1")
			.replace(/(\*\*\*|\*\*|__|~~)(?=\S)([^\n]*?\S)\1/g, "$2")
			.replace(/\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\*)/g, "$1")
			.replace(/(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\p{L}\p{N}_])/gu, "$1")
			.replace(/(?<!`)`([^`\n]+)`(?!`)/g, "$1");
	}
}
