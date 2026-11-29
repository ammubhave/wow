import {posthog} from "posthog-js";
import {useEffect} from "react";
import {toast} from "sonner";

import {track} from "./analytics";

/** Where someone opened the help chat from, so we can see which entry points get used. */
export type HelpChatPlace = "account_menu" | "footer";

/**
 * Opens PostHog Support's chat (the same panel as its floating button): bugs, ideas and questions
 * all go there, and the team answers from PostHog's Support inbox.
 */
export function openHelpChat(place: HelpChatPlace) {
  track("help_chat_opened", {place});
  if (posthog.conversations.isAvailable()) {
    posthog.conversations.open();
  } else {
    // Support turned off in PostHog, or PostHog blocked in this browser.
    toast.error("The help chat didn't load. Try turning off your ad blocker for this site.");
  }
}

/**
 * Hides PostHog's floating support button while the calling page is shown (see styles.css), for
 * pages where it would sit over the content: the app (the chat's Send button, the footer), login
 * and signup (beside the card), and the legal pages (over the text). The account menu and the
 * public footer's Support & feedback open the same chat. Phones never show it (styles.css).
 */
export function useHideSupportButton() {
  useEffect(() => {
    document.documentElement.dataset.hideSupportButton = "";
    return () => {
      delete document.documentElement.dataset.hideSupportButton;
    };
  }, []);
}
