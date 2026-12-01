import { contractTransitions, projectTransitions } from '@ecosoft/shared';

/**
 * Evaluation, award, project and contract fixtures for the API double, shaped like the
 * matrixSelect / evaluationSelect / awardSelect and the project/contract selects of the API.
 * Test data only: no real organization, auction or contract.
 */
export const ORG_RIO = '0b6f5c8e-1d2a-4c3b-9e8f-333333333333';
export const HYDRO_AUCTION = {
  id: 'a1000000-0000-4000-8000-000000000003',
  code: 'SUB-2025-014',
  title: 'Subasta hidroeléctrica de pequeña escala',
};
export const BID_JIMENOA = 'b1000000-0000-4000-8000-000000000003';
export const BID_YAQUE = 'b1000000-0000-4000-8000-000000000004';

const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const criteria = (matrix: string) => [
  {
    id: `${matrix}-c1`,
    code: 'TECHNICAL',
    title: 'Calidad técnica de la propuesta',
    type: 'TECNICA' as const,
    weight: '0.5',
    maximumScore: '100',
  },
  {
    id: `${matrix}-c2`,
    code: 'FINANCIAL',
    title: 'Competitividad económica de la oferta',
    type: 'FINANCIERA' as const,
    weight: '0.5',
    maximumScore: '100',
  },
];

export const hydroBids = (orgSolar: string) =>
  [
    {
      id: BID_JIMENOA,
      organizationId: orgSolar,
      projectName: 'Minihidro Jimenoa',
      offeredPowerMw: '12',
      offeredPrice: '4800',
      organization: {
        id: orgSolar,
        legalName: 'Solar Caribe S.R.L.',
        commercialName: 'Solar Caribe',
      },
    },
    {
      id: BID_YAQUE,
      organizationId: ORG_RIO,
      projectName: 'Central Río Yaque',
      offeredPowerMw: '15',
      offeredPrice: '4700',
      organization: {
        id: ORG_RIO,
        legalName: 'Hidro Río Yaque S.A.',
        commercialName: 'Hidro Yaque',
      },
    },
  ].map((bid) => ({
    ...bid,
    auctionId: HYDRO_AUCTION.id,
    status: 'EN_EVALUACION',
    renewableTechnologyCode: 'HYDRO',
    estimatedEnergyMwh: '52000',
    currencyCode: 'DOP',
    validUntil: iso(60),
    submittedAt: iso(-25),
    auction: { ...HYDRO_AUCTION, status: 'EN_EVALUACION', closeAt: iso(-20) },
  }));

export const matricesSeed = () => [
  {
    id: 'm1000000-0000-4000-8000-000000000001',
    auctionId: HYDRO_AUCTION.id,
    name: 'Matriz hidro pequeña escala',
    status: 'PUBLICADA',
    versionNumber: 1,
    publishedAt: iso(-18),
    createdAt: iso(-19),
    auction: { code: HYDRO_AUCTION.code, title: HYDRO_AUCTION.title, status: 'EN_EVALUACION' },
    criteria: criteria('m1'),
  },
  {
    id: 'm1000000-0000-4000-8000-000000000002',
    auctionId: HYDRO_AUCTION.id,
    name: 'Matriz hidro con ajuste de criterios',
    status: 'BORRADOR',
    versionNumber: 2,
    publishedAt: null as string | null,
    createdAt: iso(-2),
    auction: { code: HYDRO_AUCTION.code, title: HYDRO_AUCTION.title, status: 'EN_EVALUACION' },
    criteria: criteria('m2'),
  },
];

export const evaluationsSeed = (orgSolar: string) => [
  {
    id: 'e1000000-0000-4000-8000-000000000001',
    organizationId: orgSolar,
    matrixId: 'm1000000-0000-4000-8000-000000000001',
    bidId: BID_JIMENOA,
    type: 'TECNICA',
    status: 'ENVIADA',
    totalScore: '41.5',
    comments: null as string | null,
    submittedAt: iso(-10),
    evaluator: { id: 'u-ev', firstName: 'Marta', lastName: 'Rosario', email: 'm@cne.gob.do' },
    bid: {
      projectName: 'Minihidro Jimenoa',
      organizationId: orgSolar,
      organization: { legalName: 'Solar Caribe S.R.L.' },
      auction: { id: HYDRO_AUCTION.id, code: HYDRO_AUCTION.code },
    },
  },
];

export const awardsSeed = (orgSolar: string) => [
  {
    id: 'w1000000-0000-4000-8000-000000000001',
    organizationId: orgSolar,
    auctionId: HYDRO_AUCTION.id,
    bidId: BID_JIMENOA,
    resolutionNumber: 'CNE-ADJ-2026-007',
    awardedPrice: '4750',
    awardedCapacityMw: '12',
    justification: 'Mejor puntaje ponderado técnico y financiero de la subasta.',
    status: 'BORRADOR',
    approvedAt: null as string | null,
    createdAt: iso(-1),
    bid: {
      projectName: 'Minihidro Jimenoa',
      organizationId: orgSolar,
      currencyCode: 'DOP',
      organization: { legalName: 'Solar Caribe S.R.L.' },
    },
    auction: { code: HYDRO_AUCTION.code, title: HYDRO_AUCTION.title, status: 'EN_EVALUACION' },
    approvedBy: null as { firstName: string; lastName: string } | null,
  },
];

export const projectsSeed = (orgSolar: string) => [
  {
    id: 'p1000000-0000-4000-8000-000000000001',
    organizationId: orgSolar,
    name: 'Parque solar Baní II',
    status: 'EN_CONSTRUCCION',
    renewableTechnologyCode: 'SOLAR',
    province: 'Peravia',
    municipality: 'Baní',
    installedCapacityMw: '50',
    contractedCapacityMw: '0',
    estimatedOperationDate: '2027-03-01T00:00:00.000Z',
    actualOperationDate: null as string | null,
    organization: { legalName: 'Solar Caribe S.R.L.', commercialName: 'Solar Caribe' },
  },
  {
    id: 'p1000000-0000-4000-8000-000000000002',
    organizationId: ORG_RIO,
    name: 'Central Río Yaque',
    status: 'OPERATIVO',
    renewableTechnologyCode: 'HYDRO',
    province: 'Santiago',
    municipality: 'Jánico',
    installedCapacityMw: '15',
    contractedCapacityMw: '15',
    estimatedOperationDate: null as string | null,
    actualOperationDate: '2024-06-01T00:00:00.000Z' as string | null,
    organization: { legalName: 'Hidro Río Yaque S.A.', commercialName: 'Hidro Yaque' },
  },
];

export const contractsSeed = (orgSolar: string) => [
  {
    id: 'k1000000-0000-4000-8000-000000000001',
    organizationId: orgSolar,
    contractNumber: 'PPA-2026-011',
    status: 'PENDIENTE_FIRMA',
    capacityMw: '40',
    price: '79.5',
    currencyCode: 'USD',
    startDate: '2027-01-01T00:00:00.000Z',
    endDate: '2047-01-01T00:00:00.000Z',
    signatureDate: null as string | null,
    project: { name: 'Parque solar Baní II' },
    organization: { legalName: 'Solar Caribe S.R.L.' },
  },
  {
    id: 'k1000000-0000-4000-8000-000000000002',
    organizationId: ORG_RIO,
    contractNumber: 'PPA-2024-003',
    status: 'VIGENTE',
    capacityMw: '15',
    price: '4650',
    currencyCode: 'DOP',
    startDate: '2024-07-01T00:00:00.000Z',
    endDate: '2039-07-01T00:00:00.000Z',
    signatureDate: '2024-05-20T00:00:00.000Z' as string | null,
    project: { name: 'Central Río Yaque' },
    organization: { legalName: 'Hidro Río Yaque S.A.' },
  },
];

/** The same transition tables the API enforces. */
export const projectNext: Readonly<Record<string, readonly string[]>> = projectTransitions;
export const contractNext: Readonly<Record<string, readonly string[]>> = contractTransitions;
