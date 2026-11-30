import {Navbar} from "@heroui-pro/react";
import {buttonVariants, Dropdown, Header, Label, Separator} from "@heroui/react";
import {Link, useRouterState} from "@tanstack/react-router";
import {MonitorIcon, MoonIcon, PaletteIcon, SunIcon} from "lucide-react";

import {IconButton, IconTooltip} from "@/components/icon-button";
import {findDoc} from "@/docs/registry";
import {authClient} from "@/lib/auth-client";
import {openHelpChat} from "@/lib/help-chat";
import {SUPPORT_URL, trackSupportClick} from "@/lib/support";
import {m} from "@/paraglide/messages";

import {CoffeeIcon} from "./coffee-icon";
import {BrandTitle} from "./decrypted-text";
import {useTheme} from "./theme-provider";

const navLinks = () =>
  [
    {to: "/docs", label: m.pub_nav_docs()},
    {to: "/exchange", label: m.pub_nav_puzzle_exchange()},
  ] as const;

function isTheme(value: unknown): value is "light" | "dark" | "system" {
  return value === "light" || value === "dark" || value === "system";
}

function ThemeMenu() {
  const {theme, setTheme} = useTheme();
  return (
    <Dropdown>
      <IconButton variant="ghost" size="sm" label={m.pub_nav_theme()}>
        {theme === "light" ? <SunIcon /> : theme === "dark" ? <MoonIcon /> : <PaletteIcon />}
      </IconButton>
      <Dropdown.Popover className="min-w-48" placement="bottom end">
        <Dropdown.Menu
          selectedKeys={[theme]}
          selectionMode="single"
          disallowEmptySelection
          onSelectionChange={key => {
            const value = key instanceof Set ? key.values().next().value : undefined;
            if (isTheme(value)) setTheme(value);
          }}>
          <Dropdown.Section>
            <Header>{m.pub_nav_appearance()}</Header>
            <Dropdown.Item id="light">
              <Dropdown.ItemIndicator />
              <SunIcon className="text-muted size-4 shrink-0" />
              <Label>{m.pub_nav_theme_light()}</Label>
            </Dropdown.Item>
            <Dropdown.Item id="dark">
              <Dropdown.ItemIndicator />
              <MoonIcon className="text-muted size-4 shrink-0" />
              <Label>{m.pub_nav_theme_dark()}</Label>
            </Dropdown.Item>
            <Dropdown.Item id="system">
              <Dropdown.ItemIndicator />
              <MonitorIcon className="text-muted size-4 shrink-0" />
              <Label>{m.pub_nav_theme_system()}</Label>
            </Dropdown.Item>
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** Signed in: straight to the workspaces. Signed out: log in, or sign up. */
function AuthActions() {
  const {data: session, isPending} = authClient.useSession();
  if (isPending) return <div className="w-36" />;
  if (session) {
    return (
      <Link to="/workspaces" className={buttonVariants({size: "sm"})}>
        {m.pub_nav_my_workspaces()}
      </Link>
    );
  }
  return (
    <>
      <Link to="/login" className={buttonVariants({variant: "ghost", size: "sm"})}>
        {m.pub_nav_log_in()}
      </Link>
      <Link to="/signup" className={buttonVariants({size: "sm"})}>
        {m.pub_nav_get_started()}
      </Link>
    </>
  );
}

/** The header on the homepage, docs, legal and Exchange pages. */
export function PublicNavbar({className}: {className?: string}) {
  const pathname = useRouterState({select: state => state.location.pathname});
  const links = navLinks();
  return (
    <Navbar aria-label={m.pub_nav_site_label()} maxWidth="xl" className={className}>
      <Navbar.Header>
        <IconTooltip label={m.pub_nav_toggle_menu()}>
          <Navbar.MenuToggle className="md:hidden" />
        </IconTooltip>
        <Navbar.Brand>
          <Link to="/" className="flex items-center gap-2">
            <img src="/favicon.ico" alt="" className="size-6 shrink-0 rounded-full" />
            <BrandTitle className="hidden text-base font-semibold sm:inline" />
            <span className="font-semibold sm:hidden">WOW</span>
          </Link>
        </Navbar.Brand>
        <Navbar.Content className="hidden md:flex">
          {links.map(link => (
            <Navbar.Item key={link.to} href={link.to} isCurrent={pathname.startsWith(link.to)}>
              {link.label}
            </Navbar.Item>
          ))}
        </Navbar.Content>
        <Navbar.Spacer />
        <Navbar.Content>
          <ThemeMenu />
          <AuthActions />
        </Navbar.Content>
      </Navbar.Header>
      <Navbar.Menu>
        {links.map(link => (
          <Navbar.MenuItem key={link.to} href={link.to} isCurrent={pathname.startsWith(link.to)}>
            {link.label}
          </Navbar.MenuItem>
        ))}
      </Navbar.Menu>
    </Navbar>
  );
}

const footerColumns = () =>
  [
    {
      title: m.pub_footer_product(),
      links: [
        {to: "/workspaces", label: m.pub_nav_my_workspaces()},
        {to: "/workspaces/create", label: m.pub_footer_create_workspace()},
        {to: "/exchange", label: m.pub_nav_puzzle_exchange()},
      ],
    },
    {
      title: m.pub_footer_legal(),
      links: [
        {to: "/tos", label: m.pub_legal_terms_of_service()},
        {to: "/privacy-policy", label: m.pub_legal_privacy_policy()},
      ],
    },
  ] as const;

/** Docs pages the footer links to, after the docs home. */
const FOOTER_DOCS = ["start/solver", "start/captain", "tutorial", "reference/formulas", "help/faq"];

function FooterColumn({column}: {column: ReturnType<typeof footerColumns>[number]}) {
  return (
    <nav aria-label={column.title} className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">{column.title}</h2>
      {column.links.map(link => (
        <Link
          key={link.to}
          to={link.to}
          className="text-muted hover:text-foreground w-fit text-sm transition-colors">
          {link.label}
        </Link>
      ))}
    </nav>
  );
}

export function PublicFooter() {
  const columns = footerColumns();
  return (
    <footer className="border-separator border-t">
      <div className="mx-auto grid max-w-7xl gap-10 px-6 py-12 md:grid-cols-[1.5fr_repeat(3,1fr)]">
        <div className="flex flex-col items-start gap-4">
          <Link to="/" className="flex items-center gap-2">
            <img src="/favicon.ico" alt="" className="size-6 rounded-full" />
            <span className="font-semibold">{m.pub_footer_brand_full()}</span>
          </Link>
          <p className="text-muted max-w-xs text-sm">{m.pub_footer_blurb()}</p>
          <a
            className={buttonVariants({variant: "secondary", size: "sm"})}
            href={SUPPORT_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackSupportClick("footer")}>
            <CoffeeIcon aria-hidden="true" />
            {m.pub_footer_buy_me_a_puzzle()}
          </a>
        </div>
        {columns.slice(0, 1).map(column => (
          <FooterColumn key={column.title} column={column} />
        ))}
        {/* The docs' front doors (pages from the docs registry). */}
        <nav aria-label={m.pub_footer_learn()} className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold">{m.pub_footer_learn()}</h2>
          <Link
            to="/docs"
            className="text-muted hover:text-foreground w-fit text-sm transition-colors">
            {m.pub_footer_docs_home()}
          </Link>
          {FOOTER_DOCS.map(slug => (
            <Link
              key={slug}
              to="/docs/$"
              params={{_splat: slug}}
              className="text-muted hover:text-foreground w-fit text-sm transition-colors">
              {findDoc(slug)?.title}
            </Link>
          ))}
          <button
            type="button"
            onClick={() => openHelpChat("footer")}
            className="text-muted hover:text-foreground w-fit cursor-pointer text-start text-sm transition-colors">
            {m.pub_footer_support_feedback()}
          </button>
        </nav>
        {columns.slice(1).map(column => (
          <FooterColumn key={column.title} column={column} />
        ))}
      </div>
      <Separator />

      <p className="text-muted mx-auto max-w-7xl px-6 py-6 text-xs">
        {m.pub_footer_copyright({year: new Date().getFullYear()})}
      </p>
    </footer>
  );
}
