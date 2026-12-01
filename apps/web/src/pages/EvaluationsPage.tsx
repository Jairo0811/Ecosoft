import { useState } from 'react';
import {
  AddOutlined,
  CheckCircleOutlined,
  GavelOutlined,
  PublishOutlined,
} from '@mui/icons-material';
import {
  Box,
  Button,
  Card,
  Chip,
  Stack,
  Tab,
  TablePagination,
  Tabs,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useNotify } from '../components/Feedback';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '../components/PageState';
import { SummaryList } from '../components/SummaryList';
import { formatDateTime, formatMoney, formatNumber, formatUnit } from '../utils/format';
import {
  awardStatusLabels,
  awardStatusTone,
  evaluationTypeLabels,
  matrixStatusLabels,
  matrixStatusTone,
} from './lifecycle';
import { AwardDialog } from './evaluations/AwardDialog';
import { EvaluationDialog } from './evaluations/EvaluationDialog';
import { MatrixDialog } from './evaluations/MatrixDialog';
import { percent, type Award, type Evaluation, type Matrix } from './evaluations/model';
import { trustedHeaders, type Paginated } from './offers/model';

export function EvaluationsPage() {
  const { user } = useAuth();
  const can = (permission: string) => Boolean(user?.permissions.includes(permission));
  const notify = useNotify();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [dialog, setDialog] = useState<'matrix' | 'evaluation' | 'award' | null>(null);
  const [toPublish, setToPublish] = useState<Matrix | null>(null);
  const [toApprove, setToApprove] = useState<Award | null>(null);

  const matrices = useQuery({
    queryKey: ['evaluation-matrices'],
    queryFn: () =>
      apiClient.get<{ data: Matrix[] }>('/evaluations/matrices').then(({ data }) => data.data),
  });
  const evaluations = useQuery({
    queryKey: ['evaluations', { page, pageSize }],
    queryFn: () =>
      apiClient
        .get<Paginated<Evaluation>>('/evaluations', { params: { page: page + 1, pageSize } })
        .then(({ data }) => data),
    placeholderData: (previous) => previous,
  });
  const awards = useQuery({
    queryKey: ['awards'],
    queryFn: () =>
      apiClient.get<{ data: Award[] }>('/evaluations/awards/list').then(({ data }) => data.data),
    enabled: can('awards.read'),
  });

  const publish = useMutation({
    mutationFn: (matrix: Matrix) =>
      apiClient.post(`/evaluations/matrices/${matrix.id}/publish`, {}, { headers: trustedHeaders }),
    onSuccess: async (_response, matrix) => {
      setToPublish(null);
      notify(`Matriz «${matrix.name}» publicada; ${matrix.auction.code} pasa a evaluación.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['evaluation-matrices'] }),
        queryClient.invalidateQueries({ queryKey: ['auctions'] }),
        queryClient.invalidateQueries({ queryKey: ['bids'] }),
      ]);
    },
  });
  const approve = useMutation({
    mutationFn: ({ award, reason }: { award: Award; reason: string }) =>
      apiClient.post(
        `/evaluations/awards/${award.id}/approve`,
        { reason },
        { headers: trustedHeaders },
      ),
    onSuccess: async (_response, { award }) => {
      setToApprove(null);
      notify(`Adjudicación ${award.resolutionNumber} aprobada.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['awards'] }),
        queryClient.invalidateQueries({ queryKey: ['auctions'] }),
        queryClient.invalidateQueries({ queryKey: ['bids'] }),
      ]);
    },
  });

  const counts = [
    matrices.data?.length,
    evaluations.data?.pagination.total,
    can('awards.read') ? awards.data?.length : undefined,
  ];
  const tabLabel = (label: string, count: number | undefined) =>
    count === undefined ? label : `${label} (${count})`;

  return (
    <Stack spacing={3}>
      <PageHeader
        title="Evaluación y adjudicación"
        description="Matrices ponderadas, evaluación técnica y financiera separada y decisión formal trazable."
      />
      <Card>
        <Tabs
          value={tab}
          onChange={(_, value: number) => setTab(value)}
          variant="scrollable"
          allowScrollButtonsMobile
          aria-label="Secciones de evaluación"
        >
          <Tab label={tabLabel('Matrices', counts[0])} />
          <Tab label={tabLabel('Evaluaciones', counts[1])} />
          {can('awards.read') && <Tab label={tabLabel('Adjudicaciones', counts[2])} />}
        </Tabs>
      </Card>

      {tab === 0 && (
        <Stack spacing={2}>
          {can('evaluations.manage') && (
            <Box>
              <Button
                variant="contained"
                startIcon={<AddOutlined />}
                onClick={() => setDialog('matrix')}
              >
                Nueva matriz
              </Button>
            </Box>
          )}
          {matrices.isLoading ? (
            <LoadingState label="Cargando matrices" />
          ) : matrices.isError ? (
            <ErrorState error={matrices.error} onRetry={() => void matrices.refetch()} />
          ) : matrices.data?.length === 0 ? (
            <EmptyState
              title="Sin matrices de evaluación"
              description="Las matrices se crean para subastas cerradas y definen los criterios técnicos y financieros."
            />
          ) : (
            matrices.data?.map((item) => (
              <Card key={item.id} sx={{ p: 2.5 }}>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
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
                        color={matrixStatusTone(item.status)}
                        label={matrixStatusLabels[item.status] ?? item.status}
                      />
                    </Stack>
                    <Typography color="text.secondary">
                      {item.auction.code} · {item.auction.title} · versión {item.versionNumber}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {item.criteria
                        .map(
                          (criterion) =>
                            `${criterion.title} (${evaluationTypeLabels[criterion.type]}, ${percent(criterion.weight)})`,
                        )
                        .join(' · ')}
                    </Typography>
                    {item.publishedAt && (
                      <Typography variant="caption" color="text.secondary">
                        Publicada {formatDateTime(item.publishedAt)}
                      </Typography>
                    )}
                  </Box>
                  {item.status === 'BORRADOR' && can('evaluations.manage') && (
                    <Box flexShrink={0}>
                      <Button
                        startIcon={<PublishOutlined />}
                        onClick={() => {
                          publish.reset();
                          setToPublish(item);
                        }}
                      >
                        Publicar
                      </Button>
                    </Box>
                  )}
                </Stack>
              </Card>
            ))
          )}
        </Stack>
      )}

      {tab === 1 && (
        <Stack spacing={2}>
          {can('evaluations.submit') && (
            <Box>
              <Button
                variant="contained"
                startIcon={<GavelOutlined />}
                onClick={() => setDialog('evaluation')}
              >
                Registrar evaluación
              </Button>
            </Box>
          )}
          {evaluations.isLoading ? (
            <LoadingState label="Cargando evaluaciones" />
          ) : evaluations.isError ? (
            <ErrorState error={evaluations.error} onRetry={() => void evaluations.refetch()} />
          ) : evaluations.data?.data.length === 0 ? (
            <EmptyState
              title="Sin evaluaciones registradas"
              description="Las evaluaciones se registran sobre ofertas en evaluación con una matriz publicada."
            />
          ) : (
            <>
              {evaluations.data?.data.map((item) => (
                <Card key={item.id} sx={{ p: 2.5 }}>
                  <Stack
                    direction={{ xs: 'column', sm: 'row' }}
                    justifyContent="space-between"
                    gap={1.5}
                  >
                    <Box minWidth={0}>
                      <Typography component="h2" variant="subtitle1" fontWeight={800}>
                        {item.bid.projectName}
                      </Typography>
                      <Typography color="text.secondary">
                        {item.bid.auction.code} · {item.bid.organization.legalName} · Evaluación{' '}
                        {evaluationTypeLabels[item.type].toLowerCase()}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {item.evaluator.firstName} {item.evaluator.lastName} ·{' '}
                        {formatDateTime(item.submittedAt)}
                      </Typography>
                    </Box>
                    <Box flexShrink={0}>
                      <Chip
                        color="primary"
                        variant="outlined"
                        label={`${formatNumber(item.totalScore)} puntos`}
                      />
                    </Box>
                  </Stack>
                </Card>
              ))}
              <TablePagination
                component="div"
                count={evaluations.data?.pagination.total ?? 0}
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
            </>
          )}
        </Stack>
      )}

      {tab === 2 && can('awards.read') && (
        <Stack spacing={2}>
          {can('awards.manage') && (
            <Box>
              <Button
                variant="contained"
                startIcon={<AddOutlined />}
                onClick={() => setDialog('award')}
              >
                Nueva adjudicación
              </Button>
            </Box>
          )}
          {awards.isLoading ? (
            <LoadingState label="Cargando adjudicaciones" />
          ) : awards.isError ? (
            <ErrorState error={awards.error} onRetry={() => void awards.refetch()} />
          ) : awards.data?.length === 0 ? (
            <EmptyState
              title="Sin adjudicaciones"
              description="Una adjudicación se propone sobre una oferta con evaluación técnica y financiera enviadas."
            />
          ) : (
            awards.data?.map((item) => (
              <Card key={item.id} sx={{ p: 2.5 }}>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  justifyContent="space-between"
                  gap={2}
                >
                  <Box minWidth={0}>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                      <Typography component="h2" variant="subtitle1" fontWeight={800}>
                        {item.resolutionNumber}
                      </Typography>
                      <Chip
                        size="small"
                        color={awardStatusTone(item.status)}
                        label={awardStatusLabels[item.status] ?? item.status}
                      />
                    </Stack>
                    <Typography color="text.secondary">
                      {item.auction.code} · {item.bid.projectName} ·{' '}
                      {item.bid.organization.legalName}
                    </Typography>
                    <Typography>
                      {formatUnit(item.awardedCapacityMw, 'MW')} ·{' '}
                      {formatMoney(item.awardedPrice, item.bid.currencyCode ?? 'USD')}/MWh
                    </Typography>
                    {item.approvedAt && (
                      <Typography variant="caption" color="text.secondary">
                        Aprobada {formatDateTime(item.approvedAt)}
                        {item.approvedBy
                          ? ` por ${item.approvedBy.firstName} ${item.approvedBy.lastName}`
                          : ''}
                      </Typography>
                    )}
                  </Box>
                  {item.status === 'BORRADOR' && can('awards.approve') && (
                    <Box flexShrink={0}>
                      <Button
                        startIcon={<CheckCircleOutlined />}
                        onClick={() => {
                          approve.reset();
                          setToApprove(item);
                        }}
                      >
                        Aprobar
                      </Button>
                    </Box>
                  )}
                </Stack>
              </Card>
            ))
          )}
        </Stack>
      )}

      <MatrixDialog
        open={dialog === 'matrix'}
        onClose={() => setDialog(null)}
        onCreated={(name) => {
          setDialog(null);
          notify(`Matriz «${name}» creada como borrador.`);
          void queryClient.invalidateQueries({ queryKey: ['evaluation-matrices'] });
        }}
      />
      <EvaluationDialog
        open={dialog === 'evaluation'}
        matrices={matrices.data ?? []}
        onClose={() => setDialog(null)}
        onSubmitted={(projectName) => {
          setDialog(null);
          notify(`Evaluación de ${projectName} enviada.`);
          void queryClient.invalidateQueries({ queryKey: ['evaluations'] });
        }}
      />
      <AwardDialog
        open={dialog === 'award'}
        onClose={() => setDialog(null)}
        onCreated={(resolution) => {
          setDialog(null);
          notify(`Adjudicación ${resolution} registrada, pendiente de aprobación.`);
          void queryClient.invalidateQueries({ queryKey: ['awards'] });
        }}
      />

      <ConfirmDialog
        open={Boolean(toPublish)}
        title={`Publicar la matriz «${toPublish?.name ?? ''}»`}
        description="Al publicarla se archiva la versión publicada anterior de esta subasta, la subasta pasa a «En evaluación» y sus ofertas enviadas quedan en evaluación. No se puede deshacer."
        summary={
          toPublish && (
            <SummaryList
              items={[
                ['Subasta', `${toPublish.auction.code} · ${toPublish.auction.title}`],
                ['Versión', String(toPublish.versionNumber)],
                [
                  'Criterios',
                  toPublish.criteria
                    .map((criterion) => `${criterion.title} (${percent(criterion.weight)})`)
                    .join(' · '),
                ],
              ]}
            />
          )
        }
        confirmLabel="Publicar matriz"
        pending={publish.isPending}
        error={publish.error}
        onConfirm={() => toPublish && publish.mutate(toPublish)}
        onClose={() => setToPublish(null)}
      />
      <ConfirmDialog
        open={Boolean(toApprove)}
        title={`Aprobar la adjudicación ${toApprove?.resolutionNumber ?? ''}`}
        description="La aprobación es definitiva: la oferta queda adjudicada, las demás ofertas en evaluación de la subasta pasan a «No seleccionada» y la subasta a «Adjudicada»."
        summary={
          toApprove && (
            <SummaryList
              items={[
                ['Subasta', `${toApprove.auction.code} · ${toApprove.auction.title}`],
                ['Oferta', toApprove.bid.projectName],
                ['Empresa', toApprove.bid.organization.legalName],
                ['Capacidad', formatUnit(toApprove.awardedCapacityMw, 'MW')],
                [
                  'Precio',
                  `${formatMoney(toApprove.awardedPrice, toApprove.bid.currencyCode ?? 'USD')}/MWh`,
                ],
                ['Justificación', toApprove.justification],
              ]}
            />
          )
        }
        confirmLabel="Aprobar adjudicación"
        reason={{
          label: 'Fundamento de la aprobación',
          minLength: 10,
          helper: 'Mínimo 10 caracteres. Queda en el expediente y en la auditoría.',
        }}
        pending={approve.isPending}
        error={approve.error}
        onConfirm={(reason) => toApprove && approve.mutate({ award: toApprove, reason: reason! })}
        onClose={() => setToApprove(null)}
      />
    </Stack>
  );
}
