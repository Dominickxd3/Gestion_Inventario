import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * ScanGP 1.2: la persona indica sede, oficina y responsable. Lo que choca con lo registrado
 * se guarda como discrepancia de tres tipos nuevos. Solo amplía la regla CHECK: no toca datos.
 */
export class DeclaracionScanGP1795881040924 implements MigrationInterface {
    name = 'DeclaracionScanGP1795881040924'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "itam"."discrepancia" DROP CONSTRAINT "CHK_2eb6ba681ec82618a6aaff1eb4_ENUM"`);
        await queryRunner.query(`ALTER TABLE "itam"."discrepancia" ADD CONSTRAINT "CHK_318c23946883c0f80ba924c05a_ENUM" CHECK (tipo IN ('COMPONENTE_NUEVO','COMPONENTE_MOVIDO','COMPONENTE_AUSENTE','ATRIBUTO_DIFERENTE','USUARIO_DISTINTO','RESPONSABLE_DISTINTO','RESPONSABLE_DESCONOCIDO','UBICACION_DISTINTA'))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // WITH NOCHECK: las discrepancias ya guardadas de los tipos nuevos se conservan (no se borra historia);
        // la regla anterior vuelve a regir solo para filas nuevas.
        await queryRunner.query(`ALTER TABLE "itam"."discrepancia" DROP CONSTRAINT "CHK_318c23946883c0f80ba924c05a_ENUM"`);
        await queryRunner.query(`ALTER TABLE "itam"."discrepancia" WITH NOCHECK ADD CONSTRAINT "CHK_2eb6ba681ec82618a6aaff1eb4_ENUM" CHECK (tipo IN ('COMPONENTE_NUEVO','COMPONENTE_MOVIDO','COMPONENTE_AUSENTE','ATRIBUTO_DIFERENTE','USUARIO_DISTINTO'))`);
    }

}
