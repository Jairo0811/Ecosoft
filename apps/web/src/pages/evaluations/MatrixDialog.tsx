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
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { apiClient } from '../../api/client';
import { getApiErrorMessage } from '../../api/errors';
import { trustedHeaders, type Paginated } from '../offers/model';

interface AuctionOption {
  id: string;
  code: string;
  title: string;
  status: string;
}

// Mirrors matrixCreateSchema: name 5–240, criterion titles 3–240, weights summing to 1.
const schema = z.object({
  auctionId: z.string().min(1, 'Seleccione la subasta.'),
  name: z.string().trim().min(5, 'Escriba al menos 5 caracteres.').max(240),
  technicalTitle: z.string().trim().min(3, 'Escriba al menos 3 caracteres.').max(240),
  financialTitle: z.string().trim().min(3, 'Escriba al menos 3 caracteres.').max(240),
});
type MatrixForm = z.infer<typeof schema>;

const defaults: MatrixForm = {
  auctionId: '',
  name: '',
  technicalTitle: 'Calidad técnica de la propuesta',
  financialTitle: 'Competitividad económica de la oferta',
};

/** Auctions that accept a matrix: closed or already in evaluation (evaluations.routes.ts). */
const loadAuctions = async () => {
  const [closed, evaluating] = await Promise.all(
    ['CERRADA', 'EN_EVALUACION'].map((status) =>
      apiClient
        .get<Paginated<AuctionOption>>('/auctions', { params: { status, pageSize: 100 } })
        .then(({ data }) => data.data),
    ),
  );
  return [...(closed ?? []), ...(evaluating ?? [])];
};

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (name: string) => void;
}

/**
 * Two-criterion matrix (technical and financial, 50 % each, scored over 100), as the module has
 * always created them. The auction is chosen by code and title instead of typing its UUID.
 */
export function MatrixDialog({ open, onClose, onCreated }: Props) {
  const auctions = useQuery({
    queryKey: ['auctions', 'accepting-matrices'],
    queryFn: loadAuctions,
    enabled: open,
  });
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<MatrixForm>({ resolver: zodResolver(schema), defaultValues: defaults });
  useEffect(() => {
    if (open) reset(defaults);
  }, [open, reset]);

  const create = useMutation({
    mutationFn: (values: MatrixForm) =>
      apiClient.post(
        '/evaluations/matrices',
        {
          auctionId: values.auctionId,
          name: values.name,
          criteria: [
            {
              code: 'TECHNICAL',
              title: values.technicalTitle,
              type: 'TECNICA',
              weight: 0.5,
              maximumScore: 100,
              sortOrder: 1,
            },
            {
              code: 'FINANCIAL',
              title: values.financialTitle,
              type: 'FINANCIERA',
              weight: 0.5,
              maximumScore: 100,
              sortOrder: 2,
            },
          ],
        },
        { headers: trustedHeaders },
      ),
    onSuccess: (_response, values) => onCreated(values.name),
  });

  return (
    <Dialog open={open} onClose={create.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <Box
        component="form"
        noValidate
        onSubmit={(event) => void handleSubmit((values) => create.mutate(values))(event)}
      >
        <DialogTitle>Nueva matriz de evaluación</DialogTitle>
        <DialogContent>
          <Stack spacing={2.25} mt={0.5}>
            <Controller
              control={control}
              name="auctionId"
              render={({ field }) => (
                <TextField
                  {...field}
                  select
                  required
                  label="Subasta"
                  error={Boolean(errors.auctionId) || auctions.isError}
                  helperText={
                    errors.auctionId?.message ??
                    (auctions.isError
                      ? getApiErrorMessage(auctions.error)
                      : auctions.data?.length === 0
                        ? 'No hay subastas cerradas ni en evaluación.'
                        : 'Solo subastas cerradas o en evaluación.')
                  }
                >
                  {(auctions.data ?? []).map((auction) => (
                    <MenuItem key={auction.id} value={auction.id}>
                      {auction.code}: {auction.title}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
            <TextField
              required
              label="Nombre de la matriz"
              error={Boolean(errors.name)}
              helperText={errors.name?.message}
              {...register('name')}
            />
            <TextField
              required
              label="Criterio técnico"
              error={Boolean(errors.technicalTitle)}
              helperText={errors.technicalTitle?.message ?? 'Ponderación 50 % · puntaje máximo 100'}
              {...register('technicalTitle')}
            />
            <TextField
              required
              label="Criterio financiero"
              error={Boolean(errors.financialTitle)}
              helperText={errors.financialTitle?.message ?? 'Ponderación 50 % · puntaje máximo 100'}
              {...register('financialTitle')}
            />
            <Typography variant="body2" color="text.secondary">
              La matriz se crea como borrador. Al publicarla se archiva la versión publicada
              anterior de la subasta.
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
            {create.isPending ? 'Guardando…' : 'Crear borrador'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
