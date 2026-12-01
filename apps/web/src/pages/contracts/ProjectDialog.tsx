import { useEffect } from 'react';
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
} from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { apiClient } from '../../api/client';
import { getApiErrorMessage } from '../../api/errors';
import { useAuth } from '../../auth/AuthContext';
import { calendarDateToIso, hasInstitutionalRole } from '../lifecycle';
import { trustedHeaders, type Paginated } from '../offers/model';

interface Option {
  id: string;
  code?: string;
  name?: string;
  legalName?: string;
}

// Mirrors projectCreateSchema.
const baseSchema = z.object({
  organizationId: z.string(),
  name: z.string().trim().min(3, 'Escriba al menos 3 caracteres.').max(240),
  renewableTechnologyCode: z.string().min(1, 'Seleccione la tecnología.'),
  province: z.string().trim().min(2, 'Indique la provincia.').max(120),
  municipality: z.string().trim().min(2, 'Indique el municipio.').max(120),
  installedCapacityMw: z
    .string()
    .trim()
    .min(1, 'Indique la capacidad instalada.')
    .refine((value) => Number(value) > 0, 'Debe ser mayor que cero.'),
  estimatedOperationDate: z.string(),
});
type ProjectForm = z.infer<typeof baseSchema>;

const empty: ProjectForm = {
  organizationId: '',
  name: '',
  renewableTechnologyCode: '',
  province: '',
  municipality: '',
  installedCapacityMw: '',
  estimatedOperationDate: '',
};

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (name: string) => void;
}

/**
 * New energy project. Company users create it for their own organization (the API ignores any
 * other); institutional users choose an approved organization by name.
 */
export function ProjectDialog({ open, onClose, onCreated }: Props) {
  const { user } = useAuth();
  const institutional = hasInstitutionalRole(user);
  const schema = baseSchema.refine((value) => !institutional || value.organizationId.length > 0, {
    path: ['organizationId'],
    message: 'Seleccione la organización titular.',
  });
  const technologies = useQuery({
    queryKey: ['catalogs', 'ENERGY_TECHNOLOGY'],
    queryFn: () =>
      apiClient
        .get<{ data: Option[] }>('/catalogs', {
          params: { type: 'ENERGY_TECHNOLOGY', active: true },
        })
        .then(({ data }) => data.data),
    enabled: open,
  });
  const organizations = useQuery({
    queryKey: ['organizations', 'approved'],
    queryFn: () =>
      apiClient
        .get<Paginated<Option>>('/organizations', {
          params: { status: 'APPROVED', pageSize: 100 },
        })
        .then(({ data }) => data.data),
    enabled: open && institutional,
  });
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<ProjectForm>({ resolver: zodResolver(schema), defaultValues: empty });
  useEffect(() => {
    if (open) reset(empty);
  }, [open, reset]);

  const create = useMutation({
    mutationFn: (values: ProjectForm) =>
      apiClient.post(
        '/projects',
        {
          ...(institutional && values.organizationId
            ? { organizationId: values.organizationId }
            : {}),
          name: values.name.trim(),
          renewableTechnologyCode: values.renewableTechnologyCode,
          province: values.province.trim(),
          municipality: values.municipality.trim(),
          installedCapacityMw: Number(values.installedCapacityMw),
          ...(values.estimatedOperationDate
            ? { estimatedOperationDate: calendarDateToIso(values.estimatedOperationDate) }
            : {}),
        },
        { headers: trustedHeaders },
      ),
    onSuccess: (_response, values) => onCreated(values.name.trim()),
  });

  return (
    <Dialog open={open} onClose={create.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <Box
        component="form"
        noValidate
        onSubmit={(event) => void handleSubmit((values) => create.mutate(values))(event)}
      >
        <DialogTitle>Nuevo proyecto energético</DialogTitle>
        <DialogContent>
          <Stack spacing={2.25} mt={0.5}>
            {institutional && (
              <Controller
                control={control}
                name="organizationId"
                render={({ field }) => (
                  <TextField
                    {...field}
                    select
                    required
                    label="Organización titular"
                    error={Boolean(errors.organizationId) || organizations.isError}
                    helperText={
                      errors.organizationId?.message ??
                      (organizations.isError
                        ? getApiErrorMessage(organizations.error)
                        : 'Solo organizaciones aprobadas.')
                    }
                  >
                    {(organizations.data ?? []).map((item) => (
                      <MenuItem key={item.id} value={item.id}>
                        {item.legalName}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
              />
            )}
            <TextField
              required
              label="Nombre del proyecto"
              error={Boolean(errors.name)}
              helperText={errors.name?.message}
              {...register('name')}
            />
            <Controller
              control={control}
              name="renewableTechnologyCode"
              render={({ field }) => (
                <TextField
                  {...field}
                  select
                  required
                  label="Tecnología"
                  error={Boolean(errors.renewableTechnologyCode) || technologies.isError}
                  helperText={
                    errors.renewableTechnologyCode?.message ??
                    (technologies.isError ? getApiErrorMessage(technologies.error) : undefined)
                  }
                >
                  {(technologies.data ?? []).map((item) => (
                    <MenuItem key={item.id} value={item.code}>
                      {item.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                required
                fullWidth
                label="Provincia"
                error={Boolean(errors.province)}
                helperText={errors.province?.message}
                {...register('province')}
              />
              <TextField
                required
                fullWidth
                label="Municipio"
                error={Boolean(errors.municipality)}
                helperText={errors.municipality?.message}
                {...register('municipality')}
              />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                required
                fullWidth
                label="Capacidad instalada"
                inputMode="decimal"
                error={Boolean(errors.installedCapacityMw)}
                helperText={errors.installedCapacityMw?.message}
                slotProps={{
                  input: { endAdornment: <InputAdornment position="end">MW</InputAdornment> },
                }}
                {...register('installedCapacityMw')}
              />
              <TextField
                fullWidth
                type="date"
                label="Operación estimada"
                helperText="Opcional."
                slotProps={{ inputLabel: { shrink: true } }}
                {...register('estimatedOperationDate')}
              />
            </Stack>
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
            {create.isPending ? 'Guardando…' : 'Crear proyecto'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
