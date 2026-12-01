import { expect, test, type Page } from '@playwright/test';
import { BID_YAQUE, HYDRO_AUCTION } from './support/lifecycle-fixtures';
import { MockApi, loginAs } from './support/mock-api';

const card = (page: Page, text: string | RegExp) =>
  page.locator('.MuiCard-root').filter({ hasText: text });

test.describe('evaluación y adjudicación (administrador CNE)', () => {
  let api: MockApi;
  test.beforeEach(async ({ page }) => {
    api = new MockApi();
    await api.install(page);
    await loginAs(page, 'A');
    await expect(page.getByRole('heading', { level: 1, name: /Ana/ })).toBeVisible();
    await page.goto('/evaluaciones');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Evaluación y adjudicación' }),
    ).toBeVisible();
  });

  test('matriz: subasta elegida por código, validación y creación como borrador', async ({
    page,
  }) => {
    await page.getByRole('button', { name: 'Nueva matriz' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nueva matriz de evaluación' });
    await expect(dialog.getByLabel(/ID de subasta/)).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Crear borrador' }).click();
    await expect(dialog.getByText('Seleccione la subasta.')).toBeVisible();
    expect(api.sent).toHaveLength(0);

    await dialog.getByRole('combobox', { name: 'Subasta' }).click();
    await page.getByRole('option', { name: new RegExp(HYDRO_AUCTION.code) }).click();
    await dialog.getByLabel('Nombre de la matriz').fill('Mat');
    await dialog.getByRole('button', { name: 'Crear borrador' }).click();
    await expect(dialog.getByText('Escriba al menos 5 caracteres.')).toBeVisible();
    await dialog.getByLabel('Nombre de la matriz').fill('Matriz hidro 2027');
    await dialog.getByRole('button', { name: 'Crear borrador' }).click();

    await expect(page.getByText('Matriz «Matriz hidro 2027» creada como borrador.')).toBeVisible();
    await expect(dialog).toBeHidden();
    expect(api.sent.at(-1)?.body).toMatchObject({
      auctionId: HYDRO_AUCTION.id,
      name: 'Matriz hidro 2027',
    });
  });

  test('publicación confirmada: explica el efecto, se puede cancelar y archiva la anterior', async ({
    page,
  }) => {
    const draft = card(page, 'Matriz hidro con ajuste de criterios');
    await draft.getByRole('button', { name: 'Publicar' }).click();
    const dialog = page.getByRole('dialog', { name: /Publicar la matriz/ });
    await expect(dialog).toContainText('No se puede deshacer');
    await expect(dialog).toContainText(HYDRO_AUCTION.code);
    await dialog.getByRole('button', { name: 'Volver' }).click();
    await expect(dialog).toBeHidden();
    expect(api.sent).toHaveLength(0);

    await draft.getByRole('button', { name: 'Publicar' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publicar matriz' }).click();
    await expect(page.getByText(/publicada; SUB-2025-014 pasa a evaluación/)).toBeVisible();
    await expect(draft.getByText('Publicada', { exact: true })).toBeVisible();
    await expect(
      card(page, 'Matriz hidro pequeña escala').getByText('Archivada', { exact: true }),
    ).toBeVisible();
    await expect(draft.getByRole('button', { name: 'Publicar' })).toHaveCount(0);
  });

  test('evaluación: oferta y tipo elegidos de listas, puntaje limitado al máximo del criterio', async ({
    page,
  }) => {
    await page.getByRole('tab', { name: /Evaluaciones/ }).click();
    await expect(card(page, 'Minihidro Jimenoa')).toContainText('41.5 puntos');

    await page.getByRole('button', { name: 'Registrar evaluación' }).click();
    const dialog = page.getByRole('dialog', { name: 'Registrar evaluación' });
    await expect(dialog.getByLabel(/ID de oferta/)).toHaveCount(0);
    await dialog.getByRole('combobox', { name: 'Matriz publicada' }).click();
    await page.getByRole('option', { name: /Matriz hidro pequeña escala/ }).click();
    await dialog.getByRole('combobox', { name: 'Oferta en evaluación' }).click();
    await page.getByRole('option', { name: /Central Río Yaque/ }).click();
    await dialog.getByRole('combobox', { name: 'Tipo de evaluación' }).click();
    await page.getByRole('option', { name: 'Técnica' }).click();

    const score = dialog.getByLabel('Calidad técnica de la propuesta');
    await score.fill('150');
    await dialog.getByRole('button', { name: 'Enviar evaluación' }).click();
    await expect(dialog.getByText('No puede superar 100.')).toBeVisible();
    expect(api.sent).toHaveLength(0);

    await score.fill('80');
    await dialog.getByRole('button', { name: 'Enviar evaluación' }).click();
    await expect(page.getByText('Evaluación de Central Río Yaque enviada.')).toBeVisible();
    expect(api.sent.at(-1)?.body).toMatchObject({
      bidId: BID_YAQUE,
      type: 'TECNICA',
      scores: [{ criterionId: 'm1-c1', score: 80 }],
    });
    await expect(card(page, 'Central Río Yaque')).toContainText('40 puntos');
  });

  test('aprobación de adjudicación: confirmación con fundamento escrito por quien aprueba', async ({
    page,
  }) => {
    await page.getByRole('tab', { name: /Adjudicaciones/ }).click();
    const award = card(page, 'CNE-ADJ-2026-007');
    await expect(award).toContainText('Pendiente de aprobación');
    await award.getByRole('button', { name: 'Aprobar' }).click();

    const dialog = page.getByRole('dialog', { name: /Aprobar la adjudicación/ });
    await expect(dialog).toContainText('La aprobación es definitiva');
    await expect(dialog).toContainText('Minihidro Jimenoa');
    await dialog.getByRole('button', { name: 'Aprobar adjudicación' }).click();
    await expect(dialog.getByText(/Escriba al menos 10 caracteres/)).toBeVisible();
    expect(api.sent).toHaveLength(0);

    const reason = 'Resolución del pleno CNE del 20 de noviembre de 2026.';
    await dialog.getByLabel('Fundamento de la aprobación').fill(reason);
    await dialog.getByRole('button', { name: 'Aprobar adjudicación' }).click();
    await expect(page.getByText('Adjudicación CNE-ADJ-2026-007 aprobada.')).toBeVisible();
    await expect(award.getByText('Aprobada', { exact: true })).toBeVisible();
    await expect(award.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);
    expect(api.sent.at(-1)?.body).toEqual({ reason });
  });

  test('error al cargar: mensaje recuperable con reintento', async ({ page }) => {
    api.fail(/^\/evaluations\/matrices$/, 500);
    await page.reload();
    await expect(page.getByText('No fue posible cargar la información')).toBeVisible();
    api.clearFailures();
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await expect(card(page, 'Matriz hidro pequeña escala')).toBeVisible();
  });
});

test('la empresa consulta su alcance sin acciones de evaluación ni aprobación', async ({
  page,
}) => {
  await new MockApi().install(page);
  await loginAs(page, 'B');
  await expect(page.getByRole('heading', { level: 1, name: /Bruno/ })).toBeVisible();
  await page.goto('/evaluaciones');
  await expect(card(page, 'Matriz hidro pequeña escala')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nueva matriz' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Publicar' })).toHaveCount(0);

  await page.getByRole('tab', { name: /Evaluaciones/ }).click();
  await expect(card(page, 'Minihidro Jimenoa')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Registrar evaluación' })).toHaveCount(0);

  await page.getByRole('tab', { name: /Adjudicaciones/ }).click();
  await expect(card(page, 'CNE-ADJ-2026-007')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aprobar' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Nueva adjudicación' })).toHaveCount(0);
});
