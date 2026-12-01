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
import type { Award } from '../evaluations/model';
import { calendarDateToIso } from '../lifecycle';
import { trustedHeaders, type Paginated } from '../offers/model';
import type { Project } from './model';

interface ContractForm {
  contractNumber: string;
  awardId: string;
  projectId: string;
  startDate: string;
  endDate: string;
  price: string;
  capacityMw: string;
  committedEnergyMwh: string;
  conditions: string;
}

const positive = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `Indique ${label}.`)
    .refine((value) => Number(value) > 0, 'Debe ser mayor que cero.');

// Mirrors contractCreateSchema and the route's origin, capacity and price checks.
const schemaFor = (award: Award | undefined, project: Project | undefined) => {
  const available = project
    ? Number(project.installedCapacityMw) - Number(project.contractedCapacityMw)
    : undefined;
  const capacityLimit = Math.min(
    award ? Number(award.awardedCapacityMw) : Infinity,
    available ?? Infinity,
  );
  return z
    .object({
      contractNumber: z.string().trim().min(3, 'Escriba al menos 3 caracteres.').max(80),
      awardId: z.string().min(1, 'Seleccione la adjudicación.'),
      projectId: z.string().min(1, 'Seleccione el proyecto.'),
      startDate: z.string().min(1, 'Indique el inicio.'),
      endDate: z.string().min(1, 'Indique el fin.'),
      price: positive('el precio').refine(
        (value) => !award || Number(value) <= Number(award.awardedPrice),
        `No puede superar el precio adjudicado (${formatNumber(award?.awardedPrice)}).`,
      ),
      capacityMw: positive('la capacidad').refine(
        (value) => Number(value) <= capacityLimit,
        `No puede superar ${formatNumber(capacityLimit)} MW (adjudicada y disponible en el proyecto).`,
      ),
      committedEnergyMwh: positive('la energía comprometida'),
      conditions: z.string().max(20_000),
    })
    .refine((value) => !value.startDate || !value.endDate || value.endDate > value.startDate, {
      path: ['endDate'],
      message: 'La fecha final debe ser posterior al inicio.',
    });
};

const empty: ContractForm = {
  contractNumber: '',
  awardId: '',
  projectId: '',
  startDate: '',
  endDate: '',
  price: '',
  capacityMw: '',
  committedEnergyMwh: '',
  conditions: '',
};

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (contractNumber: string) => void;
}

/**
 * Draft PPA contract from an approved award. Only projects of the awarded company are offered
 * and the currency comes from the awarded bid, so the request matches the API's checks.
 */
export function ContractDialog({ open, onClose, onCreated }: Props) {
  const awards = useQuery({
    queryKey: ['awards'],
    queryFn: () =>
      apiClient.get<{ data: Award[] }>('/evaluations/awards/list').then(({ data }) => data.data),
    enabled: open,
  });
  const approved = (awards.data ?? []).filter((award) => award.status === 'APROBADA');
  const awardRef = useRef<Award | undefined>(undefined);
  const projectRef = useRef<Project | undefined>(undefined);
  const resolver = useMemo<Resolver<ContractForm>>(
    () => (values, context, options) =>
      zodResolver(schemaFor(awardRef.current, projectRef.current))(values, context, options),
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
  } = useForm<ContractForm>({ resolver, defaultValues: empty });
  useEffect(() => {
    if (open) reset(empty);
  }, [open, reset]);

  const award = approved.find((item) => item.id === watch('awardId'));
  const projects = useQuery({
    queryKey: ['projects', 'for-contract', award?.bid.organizationId],
    queryFn: () =>
      apiClient
        .get<Paginated<Project>>('/projects', {
          params: { organizationId: award!.bid.organizationId, pageSize: 100 },
        })
        .then(({ data }) => data.data.filter((project) => project.status !== 'FINALIZADO')),
    enabled: open && Boolean(award),
  });
  const project = projects.data?.find((item) => item.id === watch('projectId'));
  awardRef.current = award;
  projectRef.current = project;
  const currency = award?.bid.currencyCode ?? undefined;

  const create = useMutation({
    mutationFn: (values: ContractForm) =>
      apiClient.post(
        '/contracts',
        {
          contractNumber: values.contractNumber.trim(),
          awardId: values.awardId,
          projectId: values.projectId,
          startDate: calendarDateToIso(values.startDate),
          endDate: calendarDateToIso(values.endDate),
          price: Number(values.price),
          currencyCode: currency,
          capacityMw: Number(values.capacityMw),
          committedEnergyMwh: Number(values.committedEnergyMwh),
          ...(values.conditions.trim() ? { conditions: values.conditions.trim() } : {}),
        },
        { headers: trustedHeaders },
      ),
    onSuccess: (_response, values) => onCreated(values.contractNumber.trim().toUpperCase()),
  });

  return (
    <Dialog open={open} onClose={create.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <Box
        component="form"
        noValidate
        onSubmit={(event) => void handleSubmit((values) => create.mutate(values))(event)}
      >
        <DialogTitle>Nuevo contrato PPA</DialogTitle>
        <DialogContent>
          <Stack spacing={2.25} mt={0.5}>
            <TextField
              required
              label="Número de contrato"
              error={Boolean(errors.contractNumber)}
              helperText={errors.contractNumber?.message}
              {...register('contractNumber')}
            />
            <Controller
              control={control}
              name="awardId"
              render={({ field }) => (
                <TextField
                  {...field}
                  onChange={(event) => {
                    field.onChange(event);
                    setValue('projectId', '');
                  }}
                  select
                  required
                  label="Adjudicación aprobada"
                  error={Boolean(errors.awardId) || awards.isError}
                  helperText={
                    errors.awardId?.message ??
                    (awards.isError
                      ? getApiErrorMessage(awards.error)
                      : awards.data && approved.length === 0
                        ? 'No hay adjudicaciones aprobadas.'
                        : undefined)
                  }
                >
                  {approved.map((item) => (
                    <MenuItem key={item.id} value={item.id}>
                      {item.resolutionNumber} · {item.bid.projectName} ·{' '}
                      {item.bid.organization.legalName}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
            {award && (
              <Typography variant="body2" color="text.secondary">
                Adjudicado: {formatUnit(award.awardedCapacityMw, 'MW')} ·{' '}
                {formatMoney(award.awardedPrice, currency ?? 'USD')}/MWh
              </Typography>
            )}
            <Controller
              control={control}
              name="projectId"
              render={({ field }) => (
                <TextField
                  {...field}
                  select
                  required
                  disabled={!award}
                  label="Proyecto de la empresa adjudicada"
                  error={Boolean(errors.projectId) || projects.isError}
                  helperText={
                    errors.projectId?.message ??
                    (projects.isError
                      ? getApiErrorMessage(projects.error)
                      : project
                        ? `Disponible: ${formatUnit(
                            Number(project.installedCapacityMw) -
                              Number(project.contractedCapacityMw),
                            'MW',
                          )}`
                        : award && projects.data?.length === 0
                          ? 'La empresa no tiene proyectos activos.'
                          : undefined)
                  }
                >
                  {(projects.data ?? []).map((item) => (
                    <MenuItem key={item.id} value={item.id}>
                      {item.name} · {item.province}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                required
                fullWidth
                type="date"
                label="Inicio"
                error={Boolean(errors.startDate)}
                helperText={errors.startDate?.message}
                slotProps={{ inputLabel: { shrink: true } }}
                {...register('startDate')}
              />
              <TextField
                required
                fullWidth
                type="date"
                label="Fin"
                error={Boolean(errors.endDate)}
                helperText={errors.endDate?.message}
                slotProps={{ inputLabel: { shrink: true } }}
                {...register('endDate')}
              />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                required
                fullWidth
                label="Capacidad contratada"
                inputMode="decimal"
                error={Boolean(errors.capacityMw)}
                helperText={errors.capacityMw?.message}
                slotProps={{
                  input: { endAdornment: <InputAdornment position="end">MW</InputAdornment> },
                }}
                {...register('capacityMw')}
              />
              <TextField
                required
                fullWidth
                label="Precio"
                inputMode="decimal"
                error={Boolean(errors.price)}
                helperText={errors.price?.message ?? (currency ? `Moneda ${currency}` : undefined)}
                slotProps={{
                  input: {
                    endAdornment: (
                      <InputAdornment position="end">
                        {currency ? `${currency}/MWh` : '/MWh'}
                      </InputAdornment>
                    ),
                  },
                }}
                {...register('price')}
              />
            </Stack>
            <TextField
              required
              label="Energía comprometida"
              inputMode="decimal"
              error={Boolean(errors.committedEnergyMwh)}
              helperText={errors.committedEnergyMwh?.message}
              slotProps={{
                input: { endAdornment: <InputAdornment position="end">MWh</InputAdornment> },
              }}
              {...register('committedEnergyMwh')}
            />
            <TextField
              label="Condiciones"
              multiline
              minRows={2}
              helperText="Opcional."
              {...register('conditions')}
            />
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
            {create.isPending ? 'Guardando…' : 'Crear borrador'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
