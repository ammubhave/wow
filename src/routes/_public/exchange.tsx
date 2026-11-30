import {createFileRoute, Outlet} from "@tanstack/react-router";

import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_public/exchange")({
  component: RouteComponent,
  head: () => ({meta: [{title: m.pub_exchange_head_title()}]}),
});

function RouteComponent() {
  return (
    <div className="mx-auto flex w-full max-w-[1000px] flex-1 flex-col">
      <Outlet />
    </div>
  );
}
