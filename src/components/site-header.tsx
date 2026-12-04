import {Navbar} from "@heroui-pro/react";
import {buttonVariants} from "@heroui/react";
import {useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {BookOpenIcon, CalendarDaysIcon, ShieldIcon} from "lucide-react";

import {orpc} from "@/lib/orpc";
import {m} from "@/paraglide/messages";

import {BrandTitle} from "./decrypted-text";
import {NavUser} from "./nav-user";

export function SiteHeader() {
  // Only for whoever runs WOW (ADMIN_USER_IDS); not while logged in as someone else.
  const isAdmin = useQuery(orpc.exchange.isAdmin.queryOptions()).data === true;
  return (
    <Navbar aria-label={m.pub_nav_site_label()} maxWidth="full" size="sm">
      <Navbar.Header>
        {/* The brand gives way (truncates) on a phone, so the links and avatar always fit. */}
        <Navbar.Brand className="min-w-0 shrink">
          <Link to="/workspaces" className="flex min-w-0 items-center gap-2">
            <img src="/favicon.ico" alt="" className="size-6 shrink-0 rounded-full" />
            <BrandTitle className="truncate text-sm font-semibold text-nowrap" />
          </Link>
        </Navbar.Brand>
        <Navbar.Spacer />
        <Link
          to="/docs"
          className={buttonVariants({size: "sm", variant: "ghost"})}
          aria-label={m.pub_header_help()}
          activeProps={{className: "text-accent"}}>
          <BookOpenIcon />
          <span className="hidden sm:inline">{m.pub_header_help()}</span>
        </Link>
        {isAdmin && (
          <Link
            to="/admin"
            className={buttonVariants({size: "sm", variant: "ghost"})}
            aria-label={m.pub_header_admin()}
            activeProps={{className: "text-accent"}}>
            <ShieldIcon />
            <span className="hidden sm:inline">{m.pub_header_admin()}</span>
          </Link>
        )}
        <Link
          to="/hunts"
          className={buttonVariants({size: "sm", variant: "ghost", className: "me-2"})}
          aria-label={m.pub_header_puzzle_hunts()}
          activeProps={{className: "text-accent"}}>
          <CalendarDaysIcon />
          <span className="hidden sm:inline">{m.pub_header_hunts()}</span>
        </Link>
        <NavUser />
      </Navbar.Header>
    </Navbar>
  );
}
