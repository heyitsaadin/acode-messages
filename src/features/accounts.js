import { ls } from "../util.js";

const KEY = "am-accounts";
const PENDING = "am-switch-to";
const MAX = 8;

// The chat token is a JWT; read the account id out of it so a token is never reused for another account.
export const jwtUid = (t) => {
	try {
		const p = JSON.parse(atob(String(t).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
		return Number(p.id ?? p.sub) || null;
	} catch {
		return null;
	}
};

export class AccountsMethods {
	/* ---------- saved accounts ----------
	   Acode Messages has no logins of its own: you are whoever Acode is signed in as. So this only
	   remembers which accounts have been used here (name, picture, email) to make switching quick,
	   and makes sure nothing from one account (token, cached chat) leaks into the next. */

	accList() {
		const l = ls.get(KEY, []);
		return Array.isArray(l) ? l : [];
	}

	// Called every time the signed-in Acode user is read. Adds or refreshes that account in the list.
	accRemember(u) {
		if (!u?.id) return u;
		this.accSync(u.id);
		const list = this.accList();
		const entry = { id: u.id, name: u.name || "user", avatar_url: u.avatar_url || null, email: u.email || ls.get("cached-logged-in-user")?.email || null };
		const i = list.findIndex((a) => String(a.id) === String(u.id));
		if (i < 0) list.push(entry);
		else if (["name", "avatar_url", "email"].every((k) => list[i][k] === entry[k])) return u;
		else list[i] = entry;
		ls.set(KEY, list.slice(-MAX));
		return u;
	}

	accForget(id) {
		ls.set(KEY, this.accList().filter((a) => String(a.id) !== String(id)));
	}

	// Drops the chat token if it belongs to a different account than the one Acode is signed in as now.
	accSync(id = ls.get("cached-logged-in-user")?.id) {
		if (!id) return;
		const t = ls.get("am-token");
		const owner = t?.uid ?? jwtUid(t?.t);
		if (owner && String(owner) !== String(id)) {
			this.token = null;
			this.tokenAt = 0;
			ls.set("am-token", null);
		}
	}

	// Everything held in memory for the previous account.
	accReset() {
		this.token = null;
		this.tokenAt = 0;
		this.tokenP = null;
		this.state = { user: null, home: { groups: [], dms: [], friends: [], requests: [] }, tab: "dm", channel: null };
		this.members = {};
		this.gdata = {};
		this.lastId = 0;
		this.homeSig = null;
	}

	// When the chat tab comes back to the front, check whether Acode was switched to another account meanwhile.
	accWatch() {
		const id = ls.get("cached-logged-in-user")?.id;
		const cur = this.state?.user?.id;
		if (!id || !cur || String(id) === String(cur)) return;
		setTimeout(() => {
			this.close();
			this.accReset();
			this.open();
		}, 0);
	}

	// After a switch: say "Switched to X" once the chat opens as that account.
	accArrived() {
		const p = ls.get(PENDING);
		if (!p) return;
		const u = this.state.user;
		if (Date.now() - (p.at || 0) > 3600000) return ls.set(PENDING, null);
		if (!u?.id) return;
		// Still the same account as before the switch: keep waiting, the person hasn't switched yet.
		if (p.id ? String(p.id) !== String(u.id) : String(p.known || "") === String(u.id)) return;
		this.flash(`Signed in as ${u.name}`);
		ls.set(PENDING, null);
	}

	/* ---------- screens ---------- */

	pfsAccounts() {
		const el = this.el.bind(this);
		const cur = this.me?.id;
		const list = this.accList();
		const rows = list.map((a) => {
			const here = String(a.id) === String(cur);
			return el(
				"div",
				{ class: `am-sr${here ? "" : " tap"}`, ...(here ? {} : { onclick: () => this.accSwitchSheet(a) }) },
				this.avatar(a, 36),
				el("div", { class: "tx" }, el("b", { text: a.name }), el("small", { text: here ? "Signed in now" : a.email || "Saved account" })),
				here ? this.ico("check", 20) : this.ico("chev", 18),
			);
		});
		return [
			this.pfsLabel("Your accounts"),
			rows.length ? this.pfsGroup(...rows) : this.pfsNote("No accounts saved yet."),
			this.pfsGroup(this.pfsRow({ icon: "userplus", title: "Add another account", sub: "Sign in to a different Acode account", onclick: () => this.accSwitchSheet(null) })),
			this.pfsNote("Accounts are added here automatically the first time you open the chat while signed in to them. Only the name, picture and email are saved on this device, never passwords."),
		];
	}

	accSwitchSheet(target) {
		const name = target ? target.name : "another account";
		const nodes = [
			this.el("div", { class: "am-sub", style: "margin:0 18px 12px", text: `Acode Messages uses whichever account Acode is signed in to. To use ${name}: open your Acode profile, log out, then log in as ${target?.email || name}. Come back to the chat and it switches over by itself.` }),
			this.item("leave", "Go to Acode to switch", () => this.accGo(target), "", "Closes the chat so you can use Profile → Login"),
		];
		if (target) nodes.push(this.item("trash", "Remove from this list", () => {
			this.accForget(target.id);
			this.pfsOpen("accounts", "back");
		}, "danger", "Only forgets it here, your Acode account is untouched"));
		this.sheet(target ? `Switch to ${target.name}` : "Add another account", ...nodes);
	}

	accGo(target) {
		ls.set(PENDING, { id: target?.id || null, known: this.me?.id || null, at: Date.now() });
		this.closeSheet();
		this.close();
	}
}
