import {Card} from "@heroui/react";
import {createFileRoute} from "@tanstack/react-router";
import {MailCheckIcon} from "lucide-react";

import {AuthLayout, BackToLogin} from "@/components/auth-layout";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_public/forgot-password-check-email")({
  component: RouteComponent,
  head: () => ({meta: [{title: m.pub_check_email_head_title()}]}),
});

function RouteComponent() {
  return (
    <AuthLayout>
      <BackToLogin />
      <Card>
        <MailCheckIcon aria-hidden="true" className="text-accent size-6" />
        <Card.Header>
          <Card.Title className="text-lg font-semibold">{m.pub_check_email_title()}</Card.Title>
          <Card.Description>{m.pub_check_email_description()}</Card.Description>
        </Card.Header>
      </Card>
    </AuthLayout>
  );
}
