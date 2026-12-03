-- The Chrome Web Store gave the extension its own ID (src/lib/extension.ts), so its OAuth client's
-- redirect URI moves to that ID's chromiumapp.org address.
UPDATE `oauth_client`
SET `redirect_uris` = '["https://nimgpjcklefjcmbfjhminmkhhjdkicck.chromiumapp.org/"]', `updated_at` = 1796309000000
WHERE `client_id` = 'wow-chrome-extension';
