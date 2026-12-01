import {
  contractStatuses,
  contractTransitions,
  projectStatuses,
  projectTransitions,
  type SessionUser,
} from '@ecosoft/shared';
import { describe, expect, it } from 'vitest';
import {
  allowedEvaluationTypes,
  calendarDateToIso,
  contractStatusLabels,
  contractTransitionPermission,
  contractTransitionVerb,
  hasInstitutionalRole,
  isIrreversible,
  projectStatusLabels,
  projectTransitionVerb,
} from './lifecycle';

const userWith = (roles: string[]): SessionUser =>
  ({ id: 'u', email: 'u@x.do', firstName: 'U', lastName: 'X', roles, permissions: [] }) as never;

describe('lifecycle presentation', () => {
  it('labels every project and contract status and names every allowed transition', () => {
    for (const status of projectStatuses) {
      expect(projectStatusLabels[status]).toBeTruthy();
      for (const next of projectTransitions[status])
        expect(projectTransitionVerb(status, next)).toBeTruthy();
    }
    for (const status of contractStatuses) {
      expect(contractStatusLabels[status]).toBeTruthy();
      for (const next of contractTransitions[status])
        expect(contractTransitionVerb(status, next)).toBeTruthy();
    }
  });

  it('treats only final states as irreversible', () => {
    const finals = [
      ...projectStatuses.filter((status) => projectTransitions[status].length === 0),
      ...contractStatuses.filter((status) => contractTransitions[status].length === 0),
    ];
    expect(finals.every(isIrreversible)).toBe(true);
    expect(isIrreversible('SUSPENDIDO')).toBe(false);
    expect(isIrreversible('VIGENTE')).toBe(false);
  });

  it('requires contracts.approve only for activation', () => {
    expect(contractTransitionPermission('VIGENTE')).toBe('contracts.approve');
    expect(contractTransitionPermission('CANCELADO')).toBe('contracts.create');
  });

  it('offers evaluation types by role like assertEvaluatorType', () => {
    expect(allowedEvaluationTypes(userWith(['CNE_ADMIN']))).toEqual(['TECNICA', 'FINANCIERA']);
    expect(allowedEvaluationTypes(userWith(['TECHNICAL_EVALUATOR']))).toEqual(['TECNICA']);
    expect(allowedEvaluationTypes(userWith(['FINANCIAL_EVALUATOR']))).toEqual(['FINANCIERA']);
    expect(allowedEvaluationTypes(userWith(['COMPANY_ADMIN']))).toEqual([]);
  });

  it('recognises institutional roles like hasInstitutionalAccess', () => {
    expect(hasInstitutionalRole(userWith(['AUDITOR']))).toBe(true);
    expect(hasInstitutionalRole(userWith(['COMPANY_ADMIN']))).toBe(false);
    expect(hasInstitutionalRole(null)).toBe(false);
  });

  it('stores date-only values as UTC midnight', () => {
    expect(calendarDateToIso('2026-11-20')).toBe('2026-11-20T00:00:00.000Z');
  });
});
