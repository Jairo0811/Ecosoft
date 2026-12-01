import { expect, test, type Page } from '@playwright/test';
import { MockApi, loginAs } from './support/mock-api';

const card = (page: Page, text: string) => page.locator('.MuiCard-root').filter({ hasText: text });

const openContracts = async (page: Page) => {
  await page.goto('/contratos');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Proyectos y contratos PPA' }),
  ).toBeVisible();
};

test.describe('proyectos y contratos PPA (administrador CNE)', () => {
  let api: MockApi;
  test.beforeEach(async ({ page }) => {
    api = new MockApi();
    await api.install(page);
    await loginAs(page, 'A');
    await expect(page.getByRole('heading', { level: 1, name: /Ana/ })).toBeVisible();
    await openContracts(page);
  });

  test('proyectos: ofrece las transiciones del backend y exige el motivo del usuario', async ({
    page,
  }) => {
    const bani = card(page, 'Parque solar Baní II');
    await expect(bani).toContainText('En construcción');
    await expect(bani.getByRole('button')).toHaveText(['Declarar operativo', 'Suspender']);
    await expect(card(page, 'Central Río Yaque').getByRole('button')).toHaveText([
      'Suspender',
      'Finalizar',
    ]);

    await bani.getByRole('button', { name: 'Declarar operativo' }).click();
    const dialog = page.getByRole('dialog', { name: /Declarar operativo/ });
    await expect(dialog).toContainText('En construcción → Operativo');
    await dialog.getByRole('button', { name: 'Declarar operativo' }).click();
    await expect(dialog.getByText(/Escriba al menos 10 caracteres/)).toBeVisible();
    expect(api.sent).toHaveLength(0);

    const reason = 'Acta de puesta en servicio firmada con la ETED.';
    await dialog.getByLabel('Motivo del cambio').fill(reason);
    await dialog.getByLabel('Fecha real de entrada en operación').fill('2026-11-18');
    await dialog.getByRole('button', { name: 'Declarar operativo' }).click();
    await expect(page.getByText('Proyecto Parque solar Baní II: operativo.')).toBeVisible();
    await expect(bani).toContainText('Operativo');
    expect(api.sent.at(-1)?.body).toEqual({
      status: 'OPERATIVO',
      reason,
      actualOperationDate: '2026-11-18T00:00:00.000Z',
    });
  });

  test('activar un contrato exige la fecha real de firma; no se inventa', async ({ page }) => {
    await page.getByRole('tab', { name: /Contratos/ }).click();
    const ppa = card(page, 'PPA-2026-011');
    await expect(ppa).toContainText('Pendiente de firma');
    await expect(ppa.getByRole('button')).toHaveText(['Activar (firmado)', 'Cancelar contrato']);

    await ppa.getByRole('button', { name: 'Activar (firmado)' }).click();
    const dialog = page.getByRole('dialog', { name: /Activar \(firmado\)/ });
    const confirm = dialog.getByRole('button', { name: 'Activar (firmado)' });
    const reason = 'Contrato firmado por ambas partes ante notario.';
    await dialog.getByLabel('Motivo del cambio').fill(reason);
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel('Fecha de firma').fill('2026-11-20');
    await confirm.click();

    await expect(page.getByText('Contrato PPA-2026-011: vigente.')).toBeVisible();
    await expect(ppa).toContainText('Vigente');
    expect(api.sent.at(-1)?.body).toEqual({
      status: 'VIGENTE',
      reason,
      signatureDate: '2026-11-20T00:00:00.000Z',
    });
  });

  test('cancelar un contrato: estado final, advertido y sin acciones posteriores', async ({
    page,
  }) => {
    await page.getByRole('tab', { name: /Contratos/ }).click();
    const ppa = card(page, 'PPA-2024-003');
    await expect(ppa.getByRole('button')).toHaveText([
      'Suspender',
      'Marcar como vencido',
      'Cancelar contrato',
    ]);
    await ppa.getByRole('button', { name: 'Cancelar contrato' }).click();
    const dialog = page.getByRole('dialog', { name: /Cancelar contrato/ });
    await expect(dialog).toContainText('el cambio no se puede deshacer');
    await dialog.getByLabel('Motivo del cambio').fill('Rescisión por mutuo acuerdo de las partes.');
    await dialog.getByRole('button', { name: 'Cancelar contrato' }).click();
    await expect(page.getByText('Contrato PPA-2024-003: cancelado.')).toBeVisible();
    await expect(ppa).toContainText('Cancelado');
    await expect(ppa.getByRole('button')).toHaveCount(0);
  });

  test('nuevo contrato: adjudicación aprobada, proyectos de la empresa adjudicada y moneda de la oferta', async ({
    page,
  }) => {
    api.awards[0]!.status = 'APROBADA';
    await page.getByRole('tab', { name: /Contratos/ }).click();
    await page.getByRole('button', { name: 'Nuevo contrato PPA' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nuevo contrato PPA' });
    await expect(dialog.getByLabel(/ID de/)).toHaveCount(0);

    await dialog.getByLabel('Número de contrato').fill('ppa-2026-020');
    await dialog.getByRole('combobox', { name: 'Adjudicación aprobada' }).click();
    await page.getByRole('option', { name: /CNE-ADJ-2026-007/ }).click();
    await dialog.getByRole('combobox', { name: 'Proyecto de la empresa adjudicada' }).click();
    await expect(page.getByRole('option')).toHaveText([/Parque solar Baní II/]);
    await page.getByRole('option', { name: /Parque solar Baní II/ }).click();

    await dialog.getByLabel('Inicio').fill('2027-01-01');
    await dialog.getByLabel('Fin').fill('2026-12-01');
    await dialog.getByLabel('Capacidad contratada').fill('13');
    await dialog.getByLabel('Precio').fill('4700');
    await dialog.getByLabel('Energía comprometida').fill('50000');
    await expect(dialog).toContainText('DOP/MWh');
    await dialog.getByRole('button', { name: 'Crear borrador' }).click();
    await expect(dialog.getByText('La fecha final debe ser posterior al inicio.')).toBeVisible();
    await expect(dialog.getByText(/No puede superar 12 MW/)).toBeVisible();
    expect(api.sent).toHaveLength(0);

    await dialog.getByLabel('Fin').fill('2047-01-01');
    await dialog.getByLabel('Capacidad contratada').fill('12');
    await dialog.getByRole('button', { name: 'Crear borrador' }).click();
    await expect(page.getByText('Contrato PPA-2026-020 creado como borrador.')).toBeVisible();
    expect(api.sent.at(-1)?.body).toMatchObject({
      contractNumber: 'ppa-2026-020',
      currencyCode: 'DOP',
      capacityMw: 12,
      startDate: '2027-01-01T00:00:00.000Z',
    });
    await expect(card(page, 'PPA-2026-020')).toContainText('Borrador');
  });
});

test('la empresa ve solo sus proyectos y contratos y no puede activarlos', async ({ page }) => {
  await new MockApi().install(page);
  await loginAs(page, 'B');
  await expect(page.getByRole('heading', { level: 1, name: /Bruno/ })).toBeVisible();
  await openContracts(page);
  await expect(card(page, 'Parque solar Baní II')).toBeVisible();
  await expect(card(page, 'Central Río Yaque')).toHaveCount(0);

  await page.getByRole('tab', { name: /Contratos/ }).click();
  await expect(card(page, 'PPA-2026-011')).toBeVisible();
  await expect(card(page, 'PPA-2024-003')).toHaveCount(0);
  await expect(card(page, 'PPA-2026-011').getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Nuevo contrato PPA' })).toHaveCount(0);
});
