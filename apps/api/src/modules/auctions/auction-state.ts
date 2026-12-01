import { auctionTransitions as transitions, type AuctionStatus } from '@ecosoft/shared';
import { AppError } from '../../common/app-error';

export const assertAuctionTransition = (current: AuctionStatus, next: AuctionStatus): void => {
  if (!transitions[current].includes(next)) {
    throw new AppError(
      409,
      'INVALID_AUCTION_TRANSITION',
      `No se permite cambiar una subasta de ${current} a ${next}.`,
    );
  }
};

export const editableAuctionStatuses: readonly AuctionStatus[] = ['BORRADOR', 'PROGRAMADA'];
