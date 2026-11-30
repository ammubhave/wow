import {Alert, Button, InputGroup, Tooltip} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {useMutation, useQuery} from "@tanstack/react-query";
import {PencilIcon} from "lucide-react";
import {useState} from "react";
import {toast} from "sonner";

import {useIsReadOnly} from "@/hooks/use-is-read-only";
import {isComposing} from "@/lib/ime";
import {orpc} from "@/lib/orpc";
import {workspaceMutations} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";

import {RelativeTime} from "./activity-log";
import {ConfirmDialog} from "./confirm-dialog";
import {useAppForm} from "./form";
import {LazyMarkdown} from "./lazy-markdown";
import {SavedNote} from "./saved-flash";
import {UserHoverCard} from "./user-hover-card";

// Placeholders older versions saved as the comment itself when it was cleared; show them as empty.
const LEGACY_EMPTY_COMMENTS = new Set(["No pinned comment.", "No comment set."]);

/** The notes to show, or null when there are none (blank, or an old placeholder). */
export function visibleComment(comment: string | null) {
  return comment && !LEGACY_EMPTY_COMMENTS.has(comment.trim()) ? comment : null;
}

/**
 * Who last edited the notes, with their name card (as in the activity feed). Only their name is
 * saved with the notes, so it's matched to a member of the workspace; a name that matches no one
 * (or more than one person) is shown as plain text.
 */
function EditorName({workspaceSlug, name}: {workspaceSlug: string; name: string}) {
  const {data} = useQuery(orpc.workspaces.members.list.queryOptions({input: {workspaceSlug}}));
  const matches = data?.members.filter(member => member.user.name === name) ?? [];
  const user = matches.length === 1 ? matches[0]!.user : null;
  if (!user) return <>{name}</>;
  return (
    <UserHoverCard user={user}>
      <bdi className="text-foreground hover:text-muted cursor-default font-medium">{name}</bdi>
    </UserHoverCard>
  );
}

export function CommentBox({
  comment: rawComment,
  workspaceSlug,
  puzzleId,
  commentUpdatedAt,
  commentUpdatedBy,
  title = m.ca_comment_notes(),
}: {
  comment: string | null;
  commentUpdatedAt: Date | null;
  commentUpdatedBy: string | null;
  workspaceSlug: string;
  puzzleId?: string;
  title?: string;
}) {
  const comment = visibleComment(rawComment);
  const isReadOnly = useIsReadOnly();
  const [isEditing, setIsEditing] = useState(false);
  // The notes as they were when editing started: if they change underneath (a teammate saved), the
  // save must not silently overwrite theirs.
  const [base, setBase] = useState<string | null>(null);
  const changedUnderneath = isEditing && comment !== base;
  const [isConfirmingDiscard, setIsConfirmingDiscard] = useState(false);
  // When you last saved here, for a quiet "Saved ✓" by the heading.
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const workspaceUpdateMutation = useMutation(workspaceMutations.workspaces.update());
  const puzzleUpdateMutation = useMutation(workspaceMutations.puzzles.update());

  const saveComment = (newComment: string | null) => {
    if (puzzleId === undefined) {
      workspaceUpdateMutation.mutate({workspaceSlug, comment: newComment});
    } else {
      puzzleUpdateMutation.mutate({workspaceSlug, id: puzzleId, comment: newComment});
    }
  };

  const updateComment = (newComment: string | null) => {
    const previous = comment;
    const next = newComment?.trim() ? newComment : null;
    setIsEditing(false);
    if (next === previous) return;
    saveComment(next);
    setSavedAt(Date.now());
    toast(next ? m.ca_comment_updated_toast({title}) : m.ca_comment_cleared_toast({title}), {
      action: {label: m.ca_common_undo(), onClick: () => saveComment(previous)},
    });
  };

  const form = useAppForm({
    defaultValues: {comment: comment ?? ""},
    // Changed underneath, saving waits for the choice in the warning (keep theirs, or overwrite).
    onSubmit: ({value}) => {
      if (!changedUnderneath) updateComment(value.comment);
    },
  });

  const startEditing = () => {
    // Start from the latest comment: once edited, the form is touched and no longer follows
    // upstream changes on its own.
    form.reset({comment: comment ?? ""});
    setBase(comment);
    setIsEditing(true);
  };

  // Theirs replaces your draft, and editing goes on from there.
  const takeTheirs = () => {
    form.reset({comment: comment ?? ""});
    setBase(comment);
  };

  // Escape or Cancel: a draft with real work in it (more than a few characters changed from where
  // it started) is only thrown away once you say so.
  const cancelEditing = () => {
    const draft = form.state.values.comment.trim();
    const started = (base ?? "").trim();
    if (countChanged(draft, started) > 10) {
      setIsConfirmingDiscard(true);
    } else {
      setIsEditing(false);
    }
  };

  // A read-only workspace can't change its notes, so there's nothing to show without any.
  if (isReadOnly && !comment) return null;

  return (
    <section className="flex flex-col gap-1.5" aria-label={title}>
      <div className="flex min-h-8 items-center gap-2">
        <h3 className="text-muted text-xs font-medium">{title}</h3>
        <span className="flex flex-1">
          <SavedNote at={isEditing ? null : savedAt} />
        </span>
        {!isReadOnly && !isEditing && comment && (
          <Tooltip>
            <Tooltip.Trigger>
              <Button
                variant="ghost"
                size="sm"
                isIconOnly
                aria-label={m.ca_comment_edit({title: title.toLowerCase()})}
                onPress={startEditing}>
                <PencilIcon />
              </Button>
            </Tooltip.Trigger>
            <Tooltip.Content>{m.ca_comment_edit({title: title.toLowerCase()})}</Tooltip.Content>
          </Tooltip>
        )}
      </div>
      {isEditing && !isReadOnly ? (
        <form.AppForm>
          <form.Form className="gap-2">
            <InputGroup fullWidth variant="secondary" className="h-auto">
              <form.AppField
                name="comment"
                children={field => (
                  <field.InputGroupTextareaField
                    aria-label={title}
                    placeholder={m.ca_comment_placeholder()}
                    autoFocus
                    className="max-h-90 min-h-30 w-full resize-none"
                    onKeyDown={e => {
                      if (isComposing(e)) return;
                      if (e.key === "Escape") {
                        // Not also closing a drawer or dialog the notes are in.
                        e.stopPropagation();
                        cancelEditing();
                      }
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        void form.handleSubmit();
                      }
                    }}
                  />
                )}
              />
            </InputGroup>
            {changedUnderneath && (
              <Alert status="warning">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>
                    {m.ca_comment_changed_underneath({
                      name: commentUpdatedBy ?? m.ca_comment_a_member(),
                    })}
                  </Alert.Title>
                  <Alert.Description>{m.ca_comment_changed_description()}</Alert.Description>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onPress={takeTheirs}>
                      {m.ca_comment_keep_theirs()}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger-soft"
                      onPress={() => updateComment(form.state.values.comment)}>
                      {m.ca_comment_overwrite()}
                    </Button>
                  </div>
                </Alert.Content>
              </Alert>
            )}
            <div className="flex items-center gap-2">
              {comment && (
                <Button variant="danger-soft" size="sm" onPress={() => updateComment(null)}>
                  {m.ca_comment_clear()}
                </Button>
              )}
              <Button variant="ghost" size="sm" className="ms-auto" onPress={cancelEditing}>
                {m.ca_common_cancel()}
              </Button>
              <Button size="sm" type="submit" isDisabled={changedUnderneath}>
                {m.ca_common_save()}
              </Button>
            </div>
          </form.Form>
          <ConfirmDialog
            isOpen={isConfirmingDiscard}
            onOpenChange={setIsConfirmingDiscard}
            heading={m.ca_comment_discard_heading()}
            confirmLabel={m.ca_comment_discard()}
            onConfirm={() => {
              setIsConfirmingDiscard(false);
              setIsEditing(false);
            }}>
            {m.ca_comment_discard_body({title: title.toLowerCase()})}
          </ConfirmDialog>
        </form.AppForm>
      ) : comment ? (
        <>
          <div className="text-sm">
            <LazyMarkdown>{comment}</LazyMarkdown>
          </div>
          {(commentUpdatedAt || commentUpdatedBy) && (
            <p className="text-muted text-xs">
              {commentUpdatedBy && commentUpdatedAt ? (
                <ParaglideMessage
                  message={m.ca_comment_updated_at_by}
                  inputs={{name: commentUpdatedBy}}
                  markup={{
                    time: () => <RelativeTime date={commentUpdatedAt} />,
                    editor: () => (
                      <EditorName workspaceSlug={workspaceSlug} name={commentUpdatedBy} />
                    ),
                  }}
                />
              ) : commentUpdatedBy ? (
                <ParaglideMessage
                  message={m.ca_comment_updated_by}
                  inputs={{name: commentUpdatedBy}}
                  markup={{
                    editor: () => (
                      <EditorName workspaceSlug={workspaceSlug} name={commentUpdatedBy} />
                    ),
                  }}
                />
              ) : (
                commentUpdatedAt && (
                  <ParaglideMessage
                    message={m.ca_comment_updated_at}
                    markup={{time: () => <RelativeTime date={commentUpdatedAt} />}}
                  />
                )
              )}
            </p>
          )}
        </>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          // Pulled out by the button's padding, so the pencil lines up with the heading above.
          className="text-muted -mx-2.5 w-[calc(100%+1.25rem)] justify-start"
          onPress={startEditing}>
          <PencilIcon />
          {m.ca_comment_add_note()}
        </Button>
      )}
    </section>
  );
}

/** Roughly how many characters differ: those outside the longest common start and end. */
function countChanged(a: string, b: string) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  return Math.max(a.length, b.length) - start - end;
}
