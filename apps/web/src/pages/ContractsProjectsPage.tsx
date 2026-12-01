import { useState } from 'react';
import {
  contractTransitions,
  projectTransitions,
  type ContractStatus,
  type ProjectStatus,
} from '@ecosoft/shared';
import { AddOutlined } from '@mui/icons-material';
import {
  Box,
  Button,
  Card,
  Chip,
  Stack,
  Tab,
  TablePagination,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useNotify } from '../components/Feedback';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '../components/PageState';
import { SummaryList } from '../components/SummaryList';
import { formatCalendarDate, formatMoney, formatTechnology, formatUnit } from '../utils/format';
import { ContractDialog } from './contracts/ContractDialog';
import type { Contract, Project } from './contracts/model';
import { ProjectDialog } from './contracts/ProjectDialog';
import {
  calendarDateToIso,
  contractStatusLabels,
  contractStatusTone,
  contractTransitionPermission,
  contractTransitionVerb,
  isIrreversible,
  projectStatusLabels,
  projectStatusTone,
  projectTransitionVerb,
  todayInput,
} from './lifecycle';
import { trustedHeaders, type Paginated } from './offers/model';

type Pending =
  | { kind: 'project'; item: Project; next: ProjectStatus }
  | { kind: 'contract'; item: Contract; next: ContractStatus };

const pagination = (
  total: number,
  page: number,
  pageSize: number,
  setPage: (value: number) => void,
  setPageSize: (value: number) => void,
) => (
  <TablePagination
    component="div"
    count={total}
    page={page}
    rowsPerPage={pageSize}
    rowsPerPageOptions={[10, 20, 50]}
    onPageChange={(_, value: number) => setPage(value)}
    onRowsPerPageChange={(event) => {
      setPageSize(Number(event.target.value));
      setPage(0);
    }}
    labelRowsPerPage="Por página"
    labelDisplayedRows={({ from, to, count }) => `${from}–${to} de ${count}`}
  />
);

export function ContractsProjectsPage() {
  const { user } = useAuth();
  const can = (permission: string) => Boolean(user?.permissions.includes(permission));
  const notify = useNotify();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState(0);
  const [projectPage, setProjectPage] = useState(0);
  const [projectPageSize, setProjectPageSize] = useState(20);
  const [contractPage, setContractPage] = useState(0);
  const [contractPageSize, setContractPageSize] = useState(20);
  const [dialog, setDialog] = useState<'project' | 'contract' | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [extraDate, setExtraDate] = useState('');

  const projects = useQuery({
    queryKey: ['projects', { page: projectPage, pageSize: projectPageSize }],
    queryFn: () =>
      apiClient
        .get<Paginated<Project>>('/projects', {
          params: { page: projectPage + 1, pageSize: projectPageSize },
        })
        .then(({ data }) => data),
    placeholderData: (previous) => previous,
  });
  const contracts = useQuery({
    queryKey: ['contracts', { page: contractPage, pageSize: contractPageSize }],
    queryFn: () =>
      apiClient
        .get<Paginated<Contract>>('/contracts', {
          params: { page: contractPage + 1, pageSize: contractPageSize },
        })
        .then(({ data }) => data),
    placeholderData: (previous) => previous,
  });

  const transition = useMutation({
    mutationFn: ({ target, reason }: { target: Pending; reason: string }): Promise<unknown> =>
      target.kind === 'project'
        ? apiClient.patch(
            `/projects/${target.item.id}/status`,
            {
              status: target.next,
              reason,
              ...(target.next === 'OPERATIVO' && extraDate
                ? { actualOperationDate: calendarDateToIso(extraDate) }
                : {}),
            },
            { headers: trustedHeaders },
          )
        : apiClient.patch(
            `/contracts/${target.item.id}/status`,
            {
              status: target.next,
              reason,
              ...(target.next === 'VIGENTE' && extraDate
                ? { signatureDate: calendarDateToIso(extraDate) }
                : {}),
            },
            { headers: trustedHeaders },
          ),
    onSuccess: async (_response, { target }) => {
      setPending(null);
      if (target.kind === 'project') {
        notify(`Proyecto ${target.item.name}: ${projectStatusLabels[target.next].toLowerCase()}.`);
        await queryClient.invalidateQueries({ queryKey: ['projects'] });
      } else {
        notify(
          `Contrato ${target.item.contractNumber}: ${contractStatusLabels[target.next].toLowerCase()}.`,
        );
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['contracts'] }),
          // Activation changes the project's contracted capacity.
          queryClient.invalidateQueries({ queryKey: ['projects'] }),
        ]);
      }
    },
  });

  const open = (target: Pending) => {
    transition.reset();
    setExtraDate('');
    setPending(target);
  };
  // Activating needs a real signature date unless the contract already has one (reactivation).
  const needsSignature =
    pending?.kind === 'contract' && pending.next === 'VIGENTE' && !pending.item.signatureDate;
  const irreversible = pending ? isIrreversible(pending.next) : false;

  const totals = [projects.data?.pagination.total, contracts.data?.pagination.total];

  return (
    <Stack spacing={3}>
      <PageHeader
        title="Proyectos y contratos PPA"
        description="Seguimiento desde la adjudicación hasta la operación y la vigencia contractual."
      />
      <Card>
        <Tabs
          value={tab}
          onChange={(_, value: number) => setTab(value)}
          aria-label="Proyectos y contratos"
        >
          <Tab label={totals[0] === undefined ? 'Proyectos' : `Proyectos (${totals[0]})`} />
          <Tab label={totals[1] === undefined ? 'Contratos' : `Contratos (${totals[1]})`} />
        </Tabs>
      </Card>

      {tab === 0 && (
        <Stack spacing={2}>
          {can('projects.manage') && (
            <Box>
              <Button
                variant="contained"
                startIcon={<AddOutlined />}
                onClick={() => setDialog('project')}
              >
                Nuevo proyecto
              </Button>
            </Box>
          )}
          {projects.isLoading ? (
            <LoadingState label="Cargando proyectos" />
          ) : projects.isError ? (
            <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
          ) : projects.data?.data.length === 0 ? (
            <EmptyState
              title="Sin proyectos registrados"
              description="Los proyectos renovables respaldan la capacidad de los contratos PPA."
            />
          ) : (
            <>
              {projects.data?.data.map((item) => (
                <Card key={item.id} sx={{ p: 2.5 }}>
                  <Stack
                    direction={{ xs: 'column', md: 'row' }}
                    justifyContent="space-between"
                    gap={2}
                  >
                    <Box minWidth={0}>
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                        <Typography component="h2" variant="subtitle1" fontWeight={800}>
                          {item.name}
                        </Typography>
                        <Chip
                          size="small"
                          color={projectStatusTone(item.status)}
                          label={projectStatusLabels[item.status] ?? item.status}
                        />
                      </Stack>
                      <Typography color="text.secondary">
                        {item.organization.legalName} ·{' '}
                        {formatTechnology(item.renewableTechnologyCode)} · {item.province},{' '}
                        {item.municipality}
                      </Typography>
                      <Typography>
                        {formatUnit(item.contractedCapacityMw, 'MW')} contratados de{' '}
                        {formatUnit(item.installedCapacityMw, 'MW')} instalados
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {item.actualOperationDate
                          ? `En operación desde ${formatCalendarDate(item.actualOperationDate)}`
                          : item.estimatedOperationDate
                            ? `Operación estimada ${formatCalendarDate(item.estimatedOperationDate)}`
                            : 'Sin fecha de operación estimada'}
                      </Typography>
                    </Box>
                    {can('projects.manage') && projectTransitions[item.status]?.length > 0 && (
                      <Stack
                        direction="row"
                        spacing={1}
                        flexWrap="wrap"
                        useFlexGap
                        alignItems="flex-start"
                        justifyContent={{ md: 'flex-end' }}
                        flexShrink={0}
                      >
                        {projectTransitions[item.status].map((next) => (
                          <Button
                            key={next}
                            size="small"
                            variant={isIrreversible(next) ? 'text' : 'outlined'}
                            color={isIrreversible(next) ? 'error' : 'primary'}
                            onClick={() => open({ kind: 'project', item, next })}
                          >
                            {projectTransitionVerb(item.status, next)}
                          </Button>
                        ))}
                      </Stack>
                    )}
                  </Stack>
                </Card>
              ))}
              {pagination(
                projects.data?.pagination.total ?? 0,
                projectPage,
                projectPageSize,
                setProjectPage,
                setProjectPageSize,
              )}
            </>
          )}
        </Stack>
      )}

      {tab === 1 && (
        <Stack spacing={2}>
          {can('contracts.create') && (
            <Box>
              <Button
                variant="contained"
                startIcon={<AddOutlined />}
                onClick={() => setDialog('contract')}
              >
                Nuevo contrato PPA
              </Button>
            </Box>
          )}
          {contracts.isLoading ? (
            <LoadingState label="Cargando contratos" />
          ) : contracts.isError ? (
            <ErrorState error={contracts.error} onRetry={() => void contracts.refetch()} />
          ) : contracts.data?.data.length === 0 ? (
            <EmptyState
              title="Sin contratos PPA"
              description="Los contratos se crean a partir de una adjudicación aprobada y un proyecto de la empresa adjudicada."
            />
          ) : (
            <>
              {contracts.data?.data.map((item) => {
                const allowed = (contractTransitions[item.status] ?? []).filter((next) =>
                  can(contractTransitionPermission(next)),
                );
                return (
                  <Card key={item.id} sx={{ p: 2.5 }}>
                    <Stack
                      direction={{ xs: 'column', md: 'row' }}
                      justifyContent="space-between"
                      gap={2}
                    >
                      <Box minWidth={0}>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                          <Typography component="h2" variant="subtitle1" fontWeight={800}>
                            {item.contractNumber}
                          </Typography>
                          <Chip
                            size="small"
                            color={contractStatusTone(item.status)}
                            label={contractStatusLabels[item.status] ?? item.status}
                          />
                        </Stack>
                        <Typography color="text.secondary">
                          {item.project.name} · {item.organization.legalName}
                        </Typography>
                        <Typography>
                          {formatUnit(item.capacityMw, 'MW')} ·{' '}
                          {formatMoney(item.price, item.currencyCode)}/MWh
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          Vigencia {formatCalendarDate(item.startDate)} –{' '}
                          {formatCalendarDate(item.endDate)}
                          {item.signatureDate
                            ? ` · Firmado ${formatCalendarDate(item.signatureDate)}`
                            : ''}
                        </Typography>
                      </Box>
                      {allowed.length > 0 && (
                        <Stack
                          direction="row"
                          spacing={1}
                          flexWrap="wrap"
                          useFlexGap
                          alignItems="flex-start"
                          justifyContent={{ md: 'flex-end' }}
                          flexShrink={0}
                        >
                          {allowed.map((next) => (
                            <Button
                              key={next}
                              size="small"
                              variant={isIrreversible(next) ? 'text' : 'outlined'}
                              color={isIrreversible(next) ? 'error' : 'primary'}
                              onClick={() => open({ kind: 'contract', item, next })}
                            >
                              {contractTransitionVerb(item.status, next)}
                            </Button>
                          ))}
                        </Stack>
                      )}
                    </Stack>
                  </Card>
                );
              })}
              {pagination(
                contracts.data?.pagination.total ?? 0,
                contractPage,
                contractPageSize,
                setContractPage,
                setContractPageSize,
              )}
            </>
          )}
        </Stack>
      )}

      <ProjectDialog
        open={dialog === 'project'}
        onClose={() => setDialog(null)}
        onCreated={(name) => {
          setDialog(null);
          notify(`Proyecto ${name} registrado.`);
          void queryClient.invalidateQueries({ queryKey: ['projects'] });
        }}
      />
      <ContractDialog
        open={dialog === 'contract'}
        onClose={() => setDialog(null)}
        onCreated={(number) => {
          setDialog(null);
          notify(`Contrato ${number} creado como borrador.`);
          void queryClient.invalidateQueries({ queryKey: ['contracts'] });
        }}
      />

      <ConfirmDialog
        open={Boolean(pending)}
        title={
          pending
            ? pending.kind === 'project'
              ? `${projectTransitionVerb(pending.item.status, pending.next)}: ${pending.item.name}`
              : `${contractTransitionVerb(pending.item.status, pending.next)}: ${pending.item.contractNumber}`
            : ''
        }
        description={
          irreversible
            ? 'Es un estado final: el cambio no se puede deshacer.'
            : 'El cambio queda en el historial del registro y en la auditoría con su motivo.'
        }
        summary={
          pending && (
            <SummaryList
              items={
                pending.kind === 'project'
                  ? [
                      ['Empresa', pending.item.organization.legalName],
                      [
                        'Estado',
                        `${projectStatusLabels[pending.item.status]} → ${projectStatusLabels[pending.next]}`,
                      ],
                      ['Capacidad', formatUnit(pending.item.installedCapacityMw, 'MW')],
                    ]
                  : [
                      ['Proyecto', pending.item.project.name],
                      ['Empresa', pending.item.organization.legalName],
                      [
                        'Estado',
                        `${contractStatusLabels[pending.item.status]} → ${contractStatusLabels[pending.next]}`,
                      ],
                      [
                        'Vigencia',
                        `${formatCalendarDate(pending.item.startDate)} – ${formatCalendarDate(pending.item.endDate)}`,
                      ],
                    ]
              }
            />
          )
        }
        destructive={irreversible}
        confirmLabel={
          pending
            ? pending.kind === 'project'
              ? projectTransitionVerb(pending.item.status, pending.next)
              : contractTransitionVerb(pending.item.status, pending.next)
            : 'Confirmar'
        }
        confirmDisabled={needsSignature && !extraDate}
        reason={{ label: 'Motivo del cambio', minLength: 10 }}
        pending={transition.isPending}
        error={transition.error}
        onConfirm={(reason) => pending && transition.mutate({ target: pending, reason: reason! })}
        onClose={() => setPending(null)}
      >
        {needsSignature && (
          <TextField
            required
            fullWidth
            type="date"
            label="Fecha de firma"
            value={extraDate}
            onChange={(event) => setExtraDate(event.target.value)}
            helperText="Fecha en que las partes firmaron el contrato. Obligatoria para activarlo."
            sx={{ mt: 2.5 }}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: todayInput() } }}
          />
        )}
        {pending?.kind === 'project' && pending.next === 'OPERATIVO' && (
          <TextField
            fullWidth
            type="date"
            label="Fecha real de entrada en operación"
            value={extraDate}
            onChange={(event) => setExtraDate(event.target.value)}
            helperText="Opcional. Si se deja vacía se registra la fecha de hoy."
            sx={{ mt: 2.5 }}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: todayInput() } }}
          />
        )}
      </ConfirmDialog>
    </Stack>
  );
}
