import type { TransactionSql } from 'postgres';
import {
  checkTransition,
  type Actor,
  type ProjectStatus,
  type StyleInterest,
} from '@storybook/shared';
import { audit } from './audit';

export interface NewBook {
  /** Chosen by the client when a retry must not make a second book. */
  id?: string;
  title: string;
  occasion: string;
  intendedReader?: string;
  groupName?: string;
  periodText?: string;
  finishBy?: string | null;
  contributionDeadline?: string | null;
  revisionRounds?: number;
  styleInterest?: StyleInterest;
}

/** Creates the book and makes its creator the organiser. Returns null if the chosen id is already taken. */
export async function insertBook(tx: TransactionSql, userId: string, b: NewBook) {
  const [p] = await tx<{ id: string; status: ProjectStatus; version: number }[]>`
    insert into public.projects (id, owner_id, title, occasion, intended_reader, group_name, period_text, finish_by,
                                 contribution_deadline, revision_rounds, style_interest, terms_accepted_at)
    values (coalesce(${b.id ?? null}::uuid, gen_random_uuid()), ${userId}, ${b.title}, ${b.occasion},
            ${b.intendedReader ?? ''}, ${b.groupName ?? ''}, ${b.periodText ?? ''}, ${b.finishBy ?? null},
            coalesce(${b.contributionDeadline ?? null}::date, current_date + 7), ${b.revisionRounds ?? 2},
            ${b.styleInterest ?? 'classic'}, now())
    on conflict (id) do nothing
    returning id, status, version`;
  if (!p) return null;
  await tx`insert into public.project_members (project_id, user_id, role) values (${p.id}, ${userId}, 'organiser')`;
  await audit(tx, {
    projectId: p.id,
    actorId: userId,
    action: 'project.created',
    targetType: 'project',
    targetId: p.id,
  });
  return p;
}

/** Step 2 of the workflow: the first invitation opens collection. Does nothing in any other state. */
export async function openCollection(
  tx: TransactionSql,
  book: { projectId: string; status: ProjectStatus; actors: Actor[] },
  userId: string,
) {
  if (book.status !== 'DRAFT' || !checkTransition('DRAFT', 'COLLECTING', book.actors).ok) return;
  await tx`
    update public.projects set status = 'COLLECTING', version = version + 1
     where id = ${book.projectId} and status = 'DRAFT'`;
  await audit(tx, {
    projectId: book.projectId,
    actorId: userId,
    action: 'project.transitioned',
    targetType: 'project',
    targetId: book.projectId,
    detail: { from: 'DRAFT', to: 'COLLECTING', via: 'first_invite' },
  });
}
