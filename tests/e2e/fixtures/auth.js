export const DEFAULT_ADMIN_USER = {
  id: 1,
  email: 'admin@creditmanager.com',
  nombre: 'Admin E2E',
  nombre_completo: 'Admin E2E',
  rol: 'Administrador',
};

export async function seedAuth(page, user = DEFAULT_ADMIN_USER) {
  await page.addInitScript((userData) => {
    window.localStorage.setItem('token', 'e2e-mock-jwt-token');
    window.localStorage.setItem('user', JSON.stringify(userData));
    window.sessionStorage.setItem('arca_cert_alert_dismissed', 'true');
  }, user);
}

export async function dismissArcaOnly(page) {
  await page.addInitScript(() => {
    window.sessionStorage.setItem('arca_cert_alert_dismissed', 'true');
  });
}
