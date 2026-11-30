import {Card, Label, ListBox, Select} from "@heroui/react";

import {m} from "@/paraglide/messages";
import {
  cookieName,
  baseLocale,
  extractLocaleFromCookie,
  extractLocaleFromNavigator,
  type Locale,
  locales,
  setLocale,
} from "@/paraglide/runtime";

const AUTOMATIC = "automatic";

/** A language's name in itself ("Deutsch", "Français"), as people look for their own. */
const nativeName = (locale: Locale) =>
  new Intl.DisplayNames([locale], {type: "language"}).of(locale) ?? locale;

/**
 * The app's language: the browser's (until chosen), or one picked here. Kept in the wow_locale
 * cookie, which the server reads too (its errors, and this device's push notifications, follow it).
 * Changing it reloads the page. Shown only once the app has more than one language.
 */
export function LanguageCard() {
  if (locales.length < 2) return null;
  const chosen = extractLocaleFromCookie() ?? AUTOMATIC;
  // What "automatic" gives here: the browser's first language the app has.
  const browserLanguage = nativeName(extractLocaleFromNavigator() ?? baseLocale);
  return (
    <Card>
      <Card.Header>
        <Card.Title>{m.ca_language_title()}</Card.Title>
        <Card.Description>{m.ca_language_description()}</Card.Description>
      </Card.Header>
      <Card.Content>
        <Select
          variant="secondary"
          value={chosen}
          onChange={value => {
            if (value === chosen) return;
            if (value === AUTOMATIC) {
              // Back to the browser's language: forget the choice, and start again in it.
              document.cookie = `${cookieName}=; path=/; max-age=0`;
              location.reload();
            } else if (
              typeof value === "string" &&
              (locales as readonly string[]).includes(value)
            ) {
              void setLocale(value as Locale);
            }
          }}>
          <Label>{m.ca_language_label()}</Label>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              <ListBox.Item
                id={AUTOMATIC}
                textValue={m.ca_language_automatic({language: browserLanguage})}>
                {m.ca_language_automatic({language: browserLanguage})}
                <ListBox.ItemIndicator />
              </ListBox.Item>
              {locales.map(locale => (
                <ListBox.Item key={locale} id={locale} textValue={nativeName(locale)} lang={locale}>
                  {nativeName(locale)}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
      </Card.Content>
    </Card>
  );
}
