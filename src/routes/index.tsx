import {buttonVariants, Card, Chip} from "@heroui/react";
import {createFileRoute, Link} from "@tanstack/react-router";
import {
  ArrowRightIcon,
  CalendarDaysIcon,
  HeadphonesIcon,
  LayoutListIcon,
  ListChecksIcon,
  SheetIcon,
  TrophyIcon,
} from "lucide-react";

import {DecryptedText} from "@/components/decrypted-text";
import {BoardDemo} from "@/components/landing/board-demo";
import {LetterGlitch} from "@/components/letter-glitch";
import {PublicFooter, PublicNavbar} from "@/components/public-chrome";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/")({
  component: HomePage,
  head: () => ({
    meta: [{title: m.pub_home_title()}, {name: "description", content: m.pub_home_tagline()}],
  }),
});

function HomePage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <PublicNavbar />
      <main className="flex-1">
        <Hero />
        <Features />
        <ExchangeTeaser />
      </main>
      <PublicFooter />
    </div>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <LetterGlitch />
      {/* The glyphs fade out behind the headline and copy, so the text reads cleanly. */}
      <div
        aria-hidden="true"
        className="max-lg:bg-background/60 pointer-events-none absolute inset-0 lg:bg-[linear-gradient(to_right,var(--background)_25%,transparent_65%)]"
      />
      <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-6 pt-16 pb-20 md:pt-24 lg:grid-cols-[1fr_1.1fr] lg:pb-28">
        <div className="flex flex-col items-start gap-6">
          <Chip variant="soft" color="accent">
            {m.pub_home_hero_chip()}
          </Chip>
          <h1 className="text-5xl font-bold tracking-tight text-balance md:text-6xl">
            {m.pub_home_hero_title_line1()}
            <br />
            <span className="text-accent">
              <DecryptedText text={m.pub_home_hero_title_line2()} speed={45} />
            </span>
          </h1>
          <p className="text-muted max-w-lg text-lg text-pretty">{m.pub_home_tagline()}</p>
          <div className="flex flex-wrap gap-3">
            <Link to="/workspaces/create" className={buttonVariants({size: "lg"})}>
              {m.pub_home_start_workspace()}
            </Link>
            <Link to="/docs" className={buttonVariants({variant: "tertiary", size: "lg"})}>
              {m.pub_home_read_docs()}
            </Link>
          </div>
        </div>
        <BoardDemo />
      </div>
    </section>
  );
}

const FEATURES = () => [
  {
    Icon: LayoutListIcon,
    title: m.pub_home_feature_board_title(),
    text: m.pub_home_feature_board_text(),
  },
  {Icon: SheetIcon, title: m.pub_home_feature_page_title(), text: m.pub_home_feature_page_text()},
  {
    Icon: HeadphonesIcon,
    title: m.pub_home_feature_calls_title(),
    text: m.pub_home_feature_calls_text(),
  },
  {
    Icon: ListChecksIcon,
    title: m.pub_home_feature_guesses_title(),
    text: m.pub_home_feature_guesses_text(),
  },
  {
    Icon: TrophyIcon,
    title: m.pub_home_feature_leaderboard_title(),
    text: m.pub_home_feature_leaderboard_text(),
  },
  {
    Icon: CalendarDaysIcon,
    title: m.pub_home_feature_hunts_title(),
    text: m.pub_home_feature_hunts_text(),
  },
];

function Features() {
  return (
    <section aria-labelledby="features" className="mx-auto max-w-7xl px-6 pt-4 pb-8">
      <h2 id="features" className="text-2xl font-bold tracking-tight">
        {m.pub_home_features_heading()}
      </h2>
      <ul className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES().map(({Icon, title, text}) => (
          <li key={title} className="flex gap-4">
            <span className="bg-default text-foreground flex size-10 shrink-0 items-center justify-center">
              <Icon className="size-5" aria-hidden="true" />
            </span>
            <div className="flex flex-col gap-1">
              <h3 className="font-semibold">{title}</h3>
              <p className="text-muted text-sm text-pretty">{text}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ExchangeTeaser() {
  return (
    <section className="mx-auto max-w-7xl px-6 py-20">
      <Card className="flex-col items-start gap-6 p-8 md:flex-row md:items-center md:p-10">
        <div className="flex flex-1 flex-col gap-2">
          <span className="text-accent text-xs font-semibold tracking-wider uppercase">
            {m.pub_home_exchange_eyebrow()}
          </span>
          <h2 className="text-2xl font-bold tracking-tight">{m.pub_home_exchange_title()}</h2>
          <p className="text-muted max-w-2xl">{m.pub_home_exchange_text()}</p>
        </div>
        <Link to="/exchange" className={buttonVariants({variant: "secondary"})}>
          {m.pub_home_exchange_browse()}
          <ArrowRightIcon className="rtl:-scale-x-100" />
        </Link>
      </Card>
    </section>
  );
}
