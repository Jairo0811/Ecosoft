import { contractTransitions as transitions, type ContractStatus } from '@ecosoft/shared';
import { AppError } from '../../common/app-error';

export const assertContractTransition = (current: ContractStatus, next: ContractStatus): void => {
  if (!transitions[current].includes(next))
    throw new AppError(
      409,
      'INVALID_CONTRACT_TRANSITION',
      `No se puede cambiar de ${current} a ${next}.`,
    );
};
