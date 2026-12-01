import { projectTransitions as transitions, type ProjectStatus } from '@ecosoft/shared';
import { AppError } from '../../common/app-error';

export const assertProjectTransition = (current: ProjectStatus, next: ProjectStatus): void => {
  if (!transitions[current].includes(next))
    throw new AppError(
      409,
      'INVALID_PROJECT_TRANSITION',
      `No se puede cambiar de ${current} a ${next}.`,
    );
};
