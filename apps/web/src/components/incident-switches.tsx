'use client';

import { useActionState } from 'react';
import type { AdminIncidentResponse } from '@fmip/contracts';
import { type IncidentVerb, incidentAction } from '@/lib/incident-actions';
import { Button, FormStatus, TextField } from '@/components/ui';

const LABELS: Record<string, string> = {
  chat: 'Chat (messages and new group threads)',
  panel: 'Match panels (public posts)',
};

/** One audited change with its reason (T-2016, D-486). */
function IncidentForm({
  pageLocale,
  verb,
  target,
  label,
  askStory = false,
}: {
  pageLocale: string;
  verb: IncidentVerb;
  target: string | null;
  label: string;
  askStory?: boolean;
}) {
  const [state, formAction, pending] = useActionState(
    incidentAction.bind(null, pageLocale, verb, target),
    null,
  );
  return (
    <form action={formAction} className="flex w-full flex-wrap items-end gap-2">
      {askStory && (
        <TextField
          label="Story id"
          name="story_id"
          size="sm"
          required
          placeholder="the story's uuid"
          className="min-w-64"
        />
      )}
      <TextField
        label={`Why, for: ${label}`}
        hideLabel
        name="reason"
        size="sm"
        required
        placeholder="Say why. This is recorded."
        className="min-w-48 flex-1"
      />
      <Button
        type="submit"
        size="sm"
        pending={pending}
        pendingLabel="Recording…"
        data-testid={`incident-${verb}-${target ?? 'story'}`}
      >
        {label}
      </Button>
      {state !== null && (
        <FormStatus ok={state.ok} className="w-full">
          {state.message}
        </FormStatus>
      )}
    </form>
  );
}

/**
 * Incident switches on the moderation page (T-2016, D-486), administrators
 * only: the API answers 403 to anyone else and the page then leaves this out.
 * The same changes are on the server's CLI (`dist/cli/incident.js`, runbook
 * section 12).
 */
export function IncidentSwitches({
  pageLocale,
  incident,
}: {
  pageLocale: string;
  incident: AdminIncidentResponse;
}) {
  return (
    <section className="flex flex-col gap-4" data-testid="incident-switches">
      <h2 className="text-lg font-semibold">Incident switches</h2>
      <p className="text-sm">
        No deploy needed. A paused surface stays readable; posting answers &ldquo;Posting is paused
        for now&rdquo;. Each change is audited with your reason.
      </p>
      <ul className="flex flex-col gap-3">
        {incident.switches.map((s) => (
          <li key={s.name} className="flex flex-col gap-1">
            <p className="text-sm">
              <strong>{LABELS[s.name] ?? s.name}</strong>:{' '}
              {s.paused ? `PAUSED since ${s.changed_at} by ${s.changed_by}: ${s.reason}` : 'open'}
            </p>
            <IncidentForm
              pageLocale={pageLocale}
              verb={s.paused ? 'resume' : 'pause'}
              target={s.name}
              label={s.paused ? `Resume ${s.name}` : `Pause ${s.name}`}
            />
          </li>
        ))}
      </ul>
      <h3 className="font-semibold">Hide a news story</h3>
      <IncidentForm pageLocale={pageLocale} verb="hide" target={null} label="Hide story" askStory />
      {incident.hidden_stories.length > 0 && (
        <ul className="flex flex-col gap-3" data-testid="incident-hidden-stories">
          {incident.hidden_stories.map((h) => (
            <li key={h.story_id} className="flex flex-col gap-1">
              <p className="text-sm">
                <code>{h.story_id}</code>, hidden {h.hidden_at} by {h.hidden_by}: {h.reason}
              </p>
              <IncidentForm
                pageLocale={pageLocale}
                verb="show"
                target={h.story_id}
                label="Show again"
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
