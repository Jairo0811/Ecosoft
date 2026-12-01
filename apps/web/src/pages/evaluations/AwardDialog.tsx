import { useEffect, useMemo, useRef } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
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
import { formatMoney, formatNumber, formatUnit } from '../../utils/format';
import { trustedHeaders, type Bid, type Paginated } from '../offers/model';

interface AwardForm {
  bidId: string;
  resolutionNumber: string;
  awardedPrice: string;
  awardedCapacityMw: string;
  justification: string;
}

const positiveUpTo = (label: string, maximum: number | undefined, unit: string) =>
  z
    .string()
    .trim()
    .min(1, `Indique ${label}.`)
    .refine((value) => Number(value) > 0, 'Debe ser mayor que cero.')
    .refine(
      (value) => maximum === undefined || Number(value) <= maximum,
      `No puede superar lo ofertado (${formatNumber(maximum)} ${unit}).`,
    );

// Mirrors awardCreateSchema plus the route's AWARD_CAPACITY/PRICE_EXCEEDED checks.
const schemaFor = (bid: Bid | undefined) =>
  z.object({
    bidId: z.string().min(1, 'Seleccione la oferta.'),
    resolutionNumber: z.string().trim().min(3, 'Escriba al menos 3 caracteres.').max(80),
    awardedPrice: positiveUpTo(
      'el precio',
      bid?.offeredPrice == null ? undefined : Number(bid.offeredPrice),
      `${bid?.currencyCode ?? ''}/MWh`,
    ),
    awardedCapacityMw: positiveUpTo(
      'la capacidad',
      bid ? Number(bid.offeredPowerMw) : undefined,
      'MW',
    ),
    justification: z.string().trim().min(20, 'Escriba al menos 20 caracteres.').max(2000),
  });

const empty: AwardForm = {
  bidId: '',
  resolutionNumber: '',
  awardedPrice: '',
  awardedCapacityMw: '',
  justification: '',
};

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (resolutionNumber: string) => void;
}

/**
 * Proposes an award for a bid under evaluation. It is created pending approval; the formal
 * decision is a separate, confirmed step by someone with awards.approve.
 */
export function AwardDialog({ open, onClose, onCreated }: Props) {
  const bids = useQuery({
    queryKey: ['bids', 'under-evaluation', 'all'],
    queryFn: () =>
      apiClient
        .get<Paginated<Bid>>('/bids', { params: { status: 'EN_EVALUACION', pageSize: 100 } })
        .then(({ data }) => data.data),
    enabled: open,
  });
  const bidRef = useRef<Bid | undefined>(undefined);
  const resolver = useMemo<Resolver<AwardForm>>(
    () => (values, context, options) =>
      zodResolver(schemaFor(bidRef.current))(values, context, options),
    [],
  );
  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<AwardForm>({ resolver, defaultValues: empty });
  useEffect(() => {
    if (open) reset(empty);
  }, [open, reset]);
  const bid = bids.data?.find((item) => item.id === watch('bidId'));
  bidRef.current = bid;

  const create = useMutation({
    mutationFn: (values: AwardForm) =>
      apiClient.post(
        '/evaluations/awards',
        {
          bidId: values.bidId,
          resolutionNumber: values.resolutionNumber.trim(),
          awardedPrice: Number(values.awardedPrice),
          awardedCapacityMw: Number(values.awardedCapacityMw),
          justification: values.justification.trim(),
        },
        { headers: trustedHeaders },
      ),
    onSuccess: (_response, values) => onCreated(values.resolutionNumber.trim().toUpperCase()),
  });

  return (
    <Dialog open={open} onClose={create.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <Box
        component="form"
        noValidate
        onSubmit={(event) => void handleSubmit((values) => create.mutate(values))(event)}
      >
        <DialogTitle>Nueva adjudicación</DialogTitle>
        <DialogContent>
          <Stack spacing={2.25} mt={0.5}>
            <Controller
              control={control}
              name="bidId"
              render={({ field }) => (
                <TextField
                  {...field}
                  select
                  required
                  label="Oferta evaluada"
                  error={Boolean(errors.bidId) || bids.isError}
                  helperText={
                    errors.bidId?.message ??
                    (bids.isError
                      ? getApiErrorMessage(bids.error)
                      : bids.data?.length === 0
                        ? 'No hay ofertas en evaluación.'
                        : 'Requiere evaluación técnica y financiera enviadas.')
                  }
                >
                  {(bids.data ?? []).map((item) => (
                    <MenuItem key={item.id} value={item.id}>
                      {item.auction.code} · {item.projectName} · {item.organization.legalName}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
            {bid && (
              <Typography variant="body2" color="text.secondary">
                Ofertado: {formatUnit(bid.offeredPowerMw, 'MW')} ·{' '}
                {formatMoney(bid.offeredPrice, bid.currencyCode ?? 'USD')}/MWh
              </Typography>
            )}
            <TextField
              required
              label="Número de resolución"
              error={Boolean(errors.resolutionNumber)}
              helperText={errors.resolutionNumber?.message}
              {...register('resolutionNumber')}
            />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                required
                fullWidth
                label="Capacidad adjudicada"
                inputMode="decimal"
                error={Boolean(errors.awardedCapacityMw)}
                helperText={errors.awardedCapacityMw?.message}
                slotProps={{
                  input: { endAdornment: <InputAdornment position="end">MW</InputAdornment> },
                }}
                {...register('awardedCapacityMw')}
              />
              <TextField
                required
                fullWidth
                label="Precio adjudicado"
                inputMode="decimal"
                error={Boolean(errors.awardedPrice)}
                helperText={errors.awardedPrice?.message}
                slotProps={{
                  input: {
                    endAdornment: (
                      <InputAdornment position="end">
                        {bid?.currencyCode ? `${bid.currencyCode}/MWh` : '/MWh'}
                      </InputAdornment>
                    ),
                  },
                }}
                {...register('awardedPrice')}
              />
            </Stack>
            <TextField
              required
              label="Justificación"
              multiline
              minRows={3}
              error={Boolean(errors.justification)}
              helperText={errors.justification?.message ?? 'Mínimo 20 caracteres.'}
              slotProps={{ htmlInput: { maxLength: 2000 } }}
              {...register('justification')}
            />
            <Typography variant="body2" color="text.secondary">
              Se registra pendiente de aprobación; no cambia el estado de la subasta ni de las
              ofertas hasta que se apruebe.
            </Typography>
            {create.isError && (
              <Alert severity="error" role="alert">
                {getApiErrorMessage(create.error)}
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={onClose} disabled={create.isPending}>
            Cancelar
          </Button>
          <Button type="submit" variant="contained" disabled={create.isPending}>
            {create.isPending ? 'Guardando…' : 'Proponer adjudicación'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
