import { opcionesSqlServer } from './opciones';
describe('Autenticación SQL Server', () => {
  it('Windows no exige usuario ni contraseña SQL', () => {
    const o = opcionesSqlServer({ DB_AUTH: 'windows', DB_INSTANCE: 'SQLEXPRESS' }, 'app') as any;
    expect(o.username).toBeUndefined(); expect(o.password).toBeUndefined();
    expect(o.extra.connectionString).toContain('Trusted_Connection=Yes');
    expect(o.extra.connectionString).toContain('SQLEXPRESS');
  });
  it('conserva la autenticación SQL explícita', () => {
    const o = opcionesSqlServer({ DB_AUTH: 'sql', DB_APP_USER: 'app', DB_APP_PASSWORD: 'prueba' }, 'app') as any;
    expect(o.username).toBe('app'); expect(o.driver).toBeUndefined();
  });
  it('informa qué credencial falta en modo SQL', () => {
    expect(() => opcionesSqlServer({ DB_APP_USER: 'app' }, 'app')).toThrow('DB_APP_PASSWORD');
  });
});
