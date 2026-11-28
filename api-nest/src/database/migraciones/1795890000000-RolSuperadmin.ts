import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Rol SUPERADMIN: el proveedor de ScanGP en su instalación principal (gestiona todas las empresas).
 * Solo amplía la regla CHECK del rol: no toca datos.
 */
export class RolSuperadmin1795890000000 implements MigrationInterface {
  name = 'RolSuperadmin1795890000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE [itam].[usuario] DROP CONSTRAINT [CK_usuario_rol]`);
    await q.query(`ALTER TABLE [itam].[usuario] ADD CONSTRAINT [CK_usuario_rol] CHECK ([rol] IN ('SUPERADMIN', 'ADMIN', 'TECNICO', 'CONSULTA'))`);
  }

  public async down(q: QueryRunner): Promise<void> {
    // WITH NOCHECK: un superadministrador existente no impide revertir (vuelve a ADMIN a mano si hace falta).
    await q.query(`ALTER TABLE [itam].[usuario] DROP CONSTRAINT [CK_usuario_rol]`);
    await q.query(`ALTER TABLE [itam].[usuario] WITH NOCHECK ADD CONSTRAINT [CK_usuario_rol] CHECK ([rol] IN ('ADMIN', 'TECNICO', 'CONSULTA'))`);
  }
}
