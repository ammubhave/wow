import {describe, expect, it} from "vite-plus/test";

import {m} from "@/paraglide/messages";

import {authErrorMessage, profileErrorMessage} from "./auth-helpers";

describe("authErrorMessage", () => {
  it("puts the captcha plugin's codes into words", () => {
    expect(authErrorMessage({status: 403, code: "VERIFICATION_FAILED"}, "x")).toBe(
      m.pub_auth_code_captcha_failed()
    );
    expect(authErrorMessage({status: 400, code: "MISSING_RESPONSE"}, "x")).toBe(
      m.pub_auth_code_captcha_missing()
    );
  });
  it("says why for a 429 with a code, and asks to wait for one without", () => {
    expect(authErrorMessage({status: 429, code: "CHANGE_EMAIL_LIMIT"}, "x")).toBe(
      m.pub_profile_email_too_many()
    );
    expect(authErrorMessage({status: 429, message: "Too many requests."}, "x")).toBe(
      m.core_lib_auth_too_many_attempts()
    );
  });
});

describe("profileErrorMessage", () => {
  it("explains a Google account that couldn't be connected", () => {
    expect(profileErrorMessage("email_does_not_match")).toBe(m.pub_profile_google_email_mismatch());
    expect(profileErrorMessage("account_already_linked_to_different_user")).toBe(
      m.pub_profile_google_linked_elsewhere()
    );
    expect(profileErrorMessage("unable_to_link_account")).toBe(m.ca_account_connect_google_error());
  });
  it("explains an email change's link that didn't work", () => {
    expect(profileErrorMessage("TOKEN_EXPIRED")).toBe(m.pub_profile_email_link_expired());
    expect(profileErrorMessage("INVALID_TOKEN")).toBe(m.pub_profile_email_link_invalid());
    expect(profileErrorMessage("INVALID_USER")).toBe(m.pub_auth_code_invalid_user());
  });
});
