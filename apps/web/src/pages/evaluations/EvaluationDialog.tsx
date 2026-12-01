import { useEffect, useMemo, useRef } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import type { EvaluationType } from '@ecosoft/shared';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  InputAdornment,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { z } from 'zod';
import { apiClient } from '../../api/client';
import { getApiErrorMessage } from '../../api/errors';
import { useAuth } from '../../auth/AuthContext';
import { formatNumber, formatUnit } from '../../utils/format';
import { allowedEvaluationTypes, evaluationTypeLabels } from '../lifecycle';
import { trustedHeaders, type Bid, type Paginated } from '../offers/model';
import { percent, type Criterion, type Matrix } from './model';

interface EvaluationForm {
  matrixId: string;
  bidId: string;
  type: EvaluationType | '';
  comments: string;
  scores: Record<string, string>;
}

// Mirrors evaluationSubmitSchema; each score is checked against its criterion's maximum.
const schemaFor = (criteria: Criterion[]) =>
  z.object({
    matrixId: z.string().min(1, 'Seleccione la matriz.'),
    bidId: z.string().min(1, 'Seleccione la oferta.'),
    type: z.string().min(1, 'Seleccione el tipo de evaluación.'),
    comments: z.string().trim().max(2000, 'Máximo 2000 caracteres.'),
    scores: z.object(
      Object.fromEntries(
        criteria.map((criterion) => {
          const maximum = Number(criterion.maximumScore);
          return [
            criterion.id,
            z
              .string()
              .trim()
              .min(1, 'Indique el puntaje.')
              .refine(
                (value) => Number.isFinite(Number(value)) && Number(value) >= 0,
                'Debe ser un número mayor o igual que cero.',
              )
              .refine(
                (value) => Number(value) <= maximum,
                `No puede superar ${formatNumber(maximum)}.`,
              ),
          ];
        }),
      ),
    ),
  });

const empty: EvaluationForm = { matrixId: '', bidId: '', type: '', comments: '', scores: {} };

interface Props {
  open: boolean;
  matrices: Matrix[];
  onClose: () => void;
  onSubmitted: (projectName: string) => void;
}

/**
 * Scores one bid against the criteria of one type in a published matrix. The bid is picked from
 * the auction's bids under evaluation, and only the evaluation types the actor's role may submit
 * are offered (the API enforces both).
 */
export function EvaluationDialog({ open, matrices, onClose, onSubmitted }: Props) {
  const { user } = useAuth();
  const types = allowedEvaluationTypes(user);
  const published = matrices.filter((matrix) => matrix.status === 'PUBLICADA');
  const criteriaRef = useRef<Criterion[]>([]);
  const resolver = useMemo<Resolver<EvaluationForm>>(
    () => (values, context, options) =>
      zodResolver(schemaFor(criteriaRef.current))(values, context, options as never) as never,
    [],
  );
  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<EvaluationForm>({ resolver, defaultValues: empty });
  useEffect(() => {
    if (open) reset({ ...empty, type: types.length === 1 ? types[0]! : '' });
    // `types` is derived from the session; resetting on open is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reset]);

  const matrix = published.find((item) => item.id === watch('matrixId'));
  const type = watch('type');
  const criteria = matrix?.criteria.filter((criterion) => criterion.type === type) ?? [];
  criteriaRef.current = criteria;

  const bids = useQuery({
    queryKey: ['bids', 'under-evaluation', matrix?.auctionId],
    queryFn: () =>
      apiClient
        .get<Paginated<Bid>>('/bids', {
          params: { auctionId: matrix!.auctionId, status: 'EN_EVALUACION', pageSize: 100 },
        })
        .then(({ data }) => data.data),
    enabled: open && Boolean(matrix),
  });

  const submit = useMutation({
    mutationFn: (values: EvaluationForm) =>
      apiClient.post(
        '/evaluations',
        {
          matrixId: values.matrixId,
          bidId: values.bidId,
          type: values.type,
          ...(values.comments.trim() ? { comments: values.comments.trim() } : {}),
          scores: criteria.map((criterion) => ({
            criterionId: criterion.id,
            score: Number(values.scores[criterion.id]),
          })),
        },
        { headers: trustedHeaders },
      ),
    onSuccess: (_response, values) =>
      onSubmitted(bids.data?.find((bid) => bid.id === values.bidId)?.projectName ?? 'la oferta'),
  });

  return (
    <Dialog open={open} onClose={submit.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <Box
        component="form"
        noValidate
        onSubmit={(event) => void handleSubmit((values) => submit.mutate(values))(event)}
      >
        <DialogTitle>Registrar evaluación</DialogTitle>
        <DialogContent>
          <Stack spacing={2.25} mt={0.5}>
            {types.length === 0 && (
              <Alert severity="info">
                Su rol no puede registrar evaluaciones técnicas ni financieras.
              </Alert>
            )}
            <Controller
              control={control}
              name="matrixId"
              render={({ field }) => (
                <TextField
                  {...field}
                  onChange={(event) => {
                    field.onChange(event);
                    setValue('bidId', '');
                    setValue('scores', {});
                  }}
                  select
                  required
                  label="Matriz publicada"
                  error={Boolean(errors.matrixId)}
                  helperText={
                    errors.matrixId?.message ??
                    (published.length === 0 ? 'No hay matrices publicadas.' : undefined)
                  }
                >
                  {published.map((item) => (
                    <MenuItem key={item.id} value={item.id}>
                      {item.auction.code} · {item.name} (v{item.versionNumber})
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
            <Controller
              control={control}
              name="bidId"
              render={({ field }) => (
                <TextField
                  {...field}
                  select
                  required
                  disabled={!matrix}
                  label="Oferta en evaluación"
                  error={Boolean(errors.bidId) || bids.isError}
                  helperText={
                    errors.bidId?.message ??
                    (bids.isError
                      ? getApiErrorMessage(bids.error)
                      : matrix && bids.data?.length === 0
                        ? 'La subasta no tiene ofertas en evaluación.'
                        : undefined)
                  }
                >
                  {(bids.data ?? []).map((bid) => (
                    <MenuItem key={bid.id} value={bid.id}>
                      {bid.projectName} · {bid.organization.legalName} ·{' '}
                      {formatUnit(bid.offeredPowerMw, 'MW')}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
            <Controller
              control={control}
              name="type"
              render={({ field }) => (
                <TextField
                  {...field}
                  onChange={(event) => {
                    field.onChange(event);
                    setValue('scores', {});
                  }}
                  select
                  required
                  label="Tipo de evaluación"
                  error={Boolean(errors.type)}
                  helperText={errors.type?.message}
                >
                  {types.map((item) => (
                    <MenuItem key={item} value={item}>
                      {evaluationTypeLabels[item]}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
            {matrix && type && criteria.length === 0 && (
              <Alert severity="warning">
                La matriz no tiene criterios de tipo {evaluationTypeLabels[type].toLowerCase()}.
              </Alert>
            )}
            {criteria.length > 0 && (
              <Stack spacing={2} component="fieldset" sx={{ border: 0, p: 0, m: 0 }}>
                <Typography component="legend" variant="subtitle2" sx={{ mb: 1 }}>
                  Puntajes por criterio
                </Typography>
                {criteria.map((criterion) => (
                  <TextField
                    key={criterion.id}
                    required
                    label={criterion.title}
                    inputMode="decimal"
                    error={Boolean(errors.scores?.[criterion.id])}
                    helperText={
                      errors.scores?.[criterion.id]?.message ??
                      `Ponderación ${percent(criterion.weight)} · máximo ${formatNumber(
                        criterion.maximumScore,
                      )}`
                    }
                    slotProps={{
                      input: {
                        endAdornment: (
                          <InputAdornment position="end">
                            / {formatNumber(criterion.maximumScore)}
                          </InputAdornment>
                        ),
                      },
                    }}
                    {...register(`scores.${criterion.id}`)}
                  />
                ))}
              </Stack>
            )}
            <TextField
              label="Comentarios"
              multiline
              minRows={2}
              error={Boolean(errors.comments)}
              helperText={errors.comments?.message}
              slotProps={{ htmlInput: { maxLength: 2000 } }}
              {...register('comments')}
            />
            <Typography variant="body2" color="text.secondary">
              La evaluación se envía firmada con su usuario y no puede editarse después.
            </Typography>
            {submit.isError && (
              <Alert severity="error" role="alert">
                {getApiErrorMessage(submit.error)}
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={onClose} disabled={submit.isPending}>
            Cancelar
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={submit.isPending || criteria.length === 0}
          >
            {submit.isPending ? 'Enviando…' : 'Enviar evaluación'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
