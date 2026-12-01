import {
  institutionalRoles,
  type AwardStatus,
  type ContractStatus,
  type EvaluationType,
  type ProjectStatus,
  type SessionUser,
} from '@ecosoft/shared';

/**
 * Readable labels, colours and action verbs for the evaluation, award, project and contract
 * lifecycles. Which transitions exist comes from @ecosoft/shared (the same table the API
 * enforces); this module only decides how they are presented.
 */
export type Tone = 'default' | 'info' | 'success' | 'warning' | 'error';

export const matrixStatusLabels: Record<string, string> = {
  BORRADOR: 'Borrador',
  PUBLICADA: 'Publicada',
  ARCHIVADA: 'Archivada',
};
export const matrixStatusTone = (status: string): Tone =>
  status === 'PUBLICADA' ? 'success' : status === 'ARCHIVADA' ? 'default' : 'info';

export const evaluationTypeLabels: Record<EvaluationType, string> = {
  TECNICA: 'Técnica',
  FINANCIERA: 'Financiera',
};

export const awardStatusLabels: Record<AwardStatus, string> = {
  BORRADOR: 'Pendiente de aprobación',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
};
export const awardStatusTone = (status: string): Tone =>
  status === 'APROBADA' ? 'success' : status === 'RECHAZADA' ? 'error' : 'warning';

export const projectStatusLabels: Record<ProjectStatus, string> = {
  PROPUESTO: 'Propuesto',
  EN_DESARROLLO: 'En desarrollo',
  EN_CONSTRUCCION: 'En construcción',
  OPERATIVO: 'Operativo',
  SUSPENDIDO: 'Suspendido',
  FINALIZADO: 'Finalizado',
};
export const projectStatusTone = (status: ProjectStatus): Tone =>
  status === 'OPERATIVO'
    ? 'success'
    : status === 'SUSPENDIDO'
      ? 'warning'
      : status === 'FINALIZADO'
        ? 'default'
        : 'info';

/** Verb for moving a project to `next` (PROPUESTO is never a target). */
export const projectTransitionVerb = (current: ProjectStatus, next: ProjectStatus): string => {
  if (current === 'SUSPENDIDO' && next !== 'FINALIZADO')
    return `Reanudar (${projectStatusLabels[next].toLowerCase()})`;
  return (
    {
      PROPUESTO: 'Volver a propuesto',
      EN_DESARROLLO: 'Iniciar desarrollo',
      EN_CONSTRUCCION: 'Iniciar construcción',
      OPERATIVO: 'Declarar operativo',
      SUSPENDIDO: 'Suspender',
      FINALIZADO: 'Finalizar',
    } satisfies Record<ProjectStatus, string>
  )[next];
};

export const contractStatusLabels: Record<ContractStatus, string> = {
  BORRADOR: 'Borrador',
  PENDIENTE_FIRMA: 'Pendiente de firma',
  VIGENTE: 'Vigente',
  SUSPENDIDO: 'Suspendido',
  VENCIDO: 'Vencido',
  CANCELADO: 'Cancelado',
};
export const contractStatusTone = (status: ContractStatus): Tone =>
  status === 'VIGENTE'
    ? 'success'
    : status === 'SUSPENDIDO'
      ? 'warning'
      : status === 'CANCELADO'
        ? 'error'
        : status === 'VENCIDO'
          ? 'default'
          : 'info';

export const contractTransitionVerb = (current: ContractStatus, next: ContractStatus): string => {
  if (current === 'SUSPENDIDO' && next === 'VIGENTE') return 'Reactivar';
  return (
    {
      BORRADOR: 'Volver a borrador',
      PENDIENTE_FIRMA: 'Enviar a firma',
      VIGENTE: 'Activar (firmado)',
      SUSPENDIDO: 'Suspender',
      VENCIDO: 'Marcar como vencido',
      CANCELADO: 'Cancelar contrato',
    } satisfies Record<ContractStatus, string>
  )[next];
};

/** Activation is approved by contracts.approve; every other change needs contracts.create. */
export const contractTransitionPermission = (next: ContractStatus) =>
  next === 'VIGENTE' ? 'contracts.approve' : 'contracts.create';

/** Final states: the change cannot be undone, so the dialog says so and uses error styling. */
export const isIrreversible = (next: string) =>
  next === 'CANCELADO' || next === 'VENCIDO' || next === 'FINALIZADO';

/** Mirrors hasInstitutionalAccess() in the API (UX only; the API scopes every query). */
export const hasInstitutionalRole = (user: SessionUser | null | undefined) =>
  Boolean(user?.roles.some((role) => (institutionalRoles as readonly string[]).includes(role)));

/** Which evaluation types the actor may submit (mirrors assertEvaluatorType in the API). */
export const allowedEvaluationTypes = (user: SessionUser | null | undefined): EvaluationType[] => {
  const roles = user?.roles ?? [];
  if (roles.some((role) => role === 'SUPER_ADMIN' || role === 'CNE_ADMIN'))
    return ['TECNICA', 'FINANCIERA'];
  return [
    ...(roles.includes('TECHNICAL_EVALUATOR') ? (['TECNICA'] as const) : []),
    ...(roles.includes('FINANCIAL_EVALUATOR') ? (['FINANCIERA'] as const) : []),
  ];
};

/** `YYYY-MM-DD` from a date input → UTC midnight, the convention for date-only values. */
export const calendarDateToIso = (value: string) => `${value}T00:00:00.000Z`;

export const todayInput = () => new Date().toISOString().slice(0, 10);
