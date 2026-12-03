import { ID, DEFAULT_API, TOKEN_MS } from "./constants.js";
import { ls } from "./util.js";
import { mixin } from "./mixin.js";
import { LauncherMethods } from "./features/launcher.js";
import { NetworkMethods } from "./features/network.js";
import { UiHelpersMethods } from "./features/ui-helpers.js";
import { PageMethods } from "./features/page.js";
import { HomeMethods } from "./features/home.js";
import { SheetsMethods } from "./features/sheets.js";
import { DiscoverMethods } from "./features/discover.js";
import { PermissionsMethods } from "./features/permissions.js";
import { ServerPanelMethods } from "./features/server-panel.js";
import { BannerMethods } from "./features/banner.js";
import { GroupIconMethods } from "./features/group-icon.js";
import { MembersMethods } from "./features/members.js";
import { ChannelsMethods } from "./features/channels.js";
import { FriendsMethods } from "./features/friends.js";
import { ProfileMethods } from "./features/profile.js";
import { EditProfileMethods } from "./features/edit-profile.js";
import { AvatarDecorationMethods } from "./features/avatar-decoration.js";
import { ChatMethods } from "./features/chat.js";
import { MentionsMethods } from "./features/mentions.js";
import { MarkdownMethods } from "./features/markdown.js";
import { MessageActionsMethods } from "./features/message-actions.js";
import { PhotosMethods } from "./features/photos.js";
import { VoiceMessagesMethods } from "./features/voice-messages.js";
import { VoiceChatMethods } from "./features/voice-chat.js";
import { CodeShareMethods } from "./features/code-share.js";
import { InvitesMethods } from "./features/invites.js";
import { LinkPreviewMethods } from "./features/link-preview.js";
import { EncryptionMethods } from "./features/encryption.js";
import { ProjectMethods } from "./features/projects.js";
import { PrivacyMethods } from "./features/privacy.js";
import { OnboardingMethods } from "./features/onboarding.js";
import { SoundMethods } from "./features/sounds.js";
import { OutboxMethods } from "./features/outbox.js";
import { EmojiPickerMethods } from "./features/emoji-picker.js";
import { CropperMethods } from "./features/cropper.js";
import { ProfileSettingsMethods } from "./features/profile-settings.js";
import { ShopMethods } from "./features/shop.js";
import { TypingMethods } from "./features/typing.js";
import { UnreadMethods } from "./features/unread.js";
import { AlertMethods } from "./features/alerts.js";
import { ReactionsMethods } from "./features/reactions.js";
import { AccountsMethods } from "./features/accounts.js";
import { BotsMethods } from "./features/bots.js";
import { TranslateMethods } from "./features/translate.js";
import { QuizCardMethods } from "./features/quiz-card.js";

// The class itself only holds the constructor and settings. Everything else lives in
// features/*.js and is attached below, so `this` works the same across all files.
export class AcodeMessages {
	constructor() {
		this.appSettings = acode.require("settings");
		this.config = acode.require("config") || acode.require("constants") || {};
		this.Page = acode.require("page");
		this.actionStack = acode.require("actionStack") || window.actionStack;
		this.state = { user: null, home: { groups: [], dms: [], friends: [], requests: [] }, tab: "dm", channel: null };
		this.view = "home";
		this.lastId = 0;
		this.members = {};
		this.gdata = {};
		const t = ls.get("am-token");
		this.token = t && Date.now() - t.at < TOKEN_MS - 60000 ? t.t : null;
		this.tokenAt = this.token ? t.at : 0;
		this.accSync(); // a token left over from another Acode account must not be reused
	}

	get settings() {
		const all = this.appSettings.value;
		if (!all[ID]) {
			all[ID] = {};
			this.appSettings.update(false);
		} else if (all[ID].apiUrl) {
			delete all[ID].apiUrl; // the server address is fixed now, so drop any address saved by an older version
			this.appSettings.update(false);
		}
		return all[ID];
	}

	// The server address is not configurable: it is always the default one.
	get base() {
		return String(DEFAULT_API).replace(/\/$/, "");
	}

	get settingsUi() {
		return {
			list: [
				{
					key: "editProfile",
					text: "Edit profile",
					info: "Change your picture, banner, name, about me and who can see your profile.",
				},
				{
					key: "myBots",
					text: "My bots",
					info: "Make bots, copy their tokens and add them to the groups you manage.",
				},
				{
					key: "sendSound",
					text: "Send sound",
					info: "Play a short sound when a message is sent.",
					checkbox: this.settings.sendSound !== false,
				},
				{
					key: "receiveSound",
					text: "Receive sound",
					info: "Play a soft sound when someone else's message arrives in the chat you have open.",
					checkbox: this.settings.receiveSound !== false,
				},
				{
					key: "dmLinkPreviews",
					text: "Link previews in DMs",
					info: "Show a preview card under links in direct messages. The link is sent to the server to load the preview, so turn this off if you want DMs to stay fully private.",
					checkbox: this.settings.dmLinkPreviews !== false,
				},
			],
			cb: (key, value) => {
				if (key === "editProfile") {
					this.openEditProfile();
					return;
				}
				if (key === "myBots") {
					this.openBots();
					return;
				}
				if (key === "sendSound") {
					this.settings.sendSound = !!value;
					this.appSettings.update();
					if (value) this.playSendSound();
					return;
				}
				if (key === "dmLinkPreviews") {
					this.settings.dmLinkPreviews = !!value;
					this.appSettings.update();
					return;
				}
				if (key === "receiveSound") {
					this.settings.receiveSound = !!value;
					this.appSettings.update();
					if (value) {
						this.rxAt = 0;
						this.primeSound();
						setTimeout(() => this.playReceiveSound(), 150); // the audio needs a moment to wake up after the tap
					}
					return;
				}
			},
		};
	}
}

mixin(AcodeMessages, [
	LauncherMethods,
	NetworkMethods,
	UiHelpersMethods,
	PageMethods,
	HomeMethods,
	SheetsMethods,
	DiscoverMethods,
	PermissionsMethods,
	ServerPanelMethods,
	BannerMethods,
	GroupIconMethods,
	MembersMethods,
	ChannelsMethods,
	FriendsMethods,
	ProfileMethods,
	EditProfileMethods,
	AvatarDecorationMethods,
	ChatMethods,
	MentionsMethods,
	MarkdownMethods,
	MessageActionsMethods,
	PhotosMethods,
	VoiceMessagesMethods,
	VoiceChatMethods,
	CodeShareMethods,
	InvitesMethods,
	LinkPreviewMethods,
	EncryptionMethods,
	ProjectMethods,
	PrivacyMethods,
	OnboardingMethods,
	SoundMethods,
	OutboxMethods,
	EmojiPickerMethods,
	CropperMethods,
	ProfileSettingsMethods,
	ShopMethods,
	TypingMethods,
	UnreadMethods,
	AlertMethods,
	ReactionsMethods,
	AccountsMethods,
	BotsMethods,
	TranslateMethods,
	QuizCardMethods,
]);
