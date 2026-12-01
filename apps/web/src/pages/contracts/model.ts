import type { ContractStatus, ProjectStatus } from '@ecosoft/shared';

/** Response shapes of projects.routes.ts and contracts.routes.ts used by the page. */
export interface Project {
  id: string;
  organizationId: string;
  name: string;
  status: ProjectStatus;
  renewableTechnologyCode: string;
  province: string;
  municipality: string;
  installedCapacityMw: string;
  contractedCapacityMw: string;
  estimatedOperationDate: string | null;
  actualOperationDate: string | null;
  organization: { legalName: string; commercialName?: string | null };
}

export interface Contract {
  id: string;
  contractNumber: string;
  status: ContractStatus;
  capacityMw: string;
  price: string;
  currencyCode: string;
  startDate: string;
  endDate: string;
  signatureDate: string | null;
  project: { name: string };
  organization: { legalName: string };
}
