import { MigrationInterface, QueryRunner } from 'typeorm';

/** Marca de los movimientos creados al recodificar: permite revertir y distinguirlos en el historial. */
export const ORIGEN_RECODIFICACION = 'migracion-codigos-por-tipo';

/** Prefijo de código de cada tipo de componente sembrado (los demás usan las 3 primeras letras de su código). */
export const PREFIJOS_INICIALES: Record<string, string> = {
  RAM: 'RAM',
  DISCO: 'DIS',
  MONITOR: 'MON',
  BATERIA: 'BAT',
  CARGADOR: 'CAR',
  MOUSE: 'MOU',
  TECLADO: 'TEC',
  RED: 'RED',
  GPU: 'GPU',
  OTRO: 'OTR',
};

/** Dígitos del correlativo (RAM00001). Debe coincidir con DIGITOS_CODIGO_COMPONENTE en componentes/codigo-componente.ts. */
const DIGITOS = 5;

/**
 * Códigos de componente por tipo: RAM00001, DIS00001, MON00001…
 * - tipo_componente gana prefijo_codigo (único) y ultimo_numero (correlativo propio de cada tipo).
 * - Los componentes existentes se recodifican en orden de alta y cada cambio queda en su historial.
 * - Se retiran el prefijo global de componentes (organizacion_config.prefijo_componente) y la secuencia seq_componente.
 */
export class CodigosPorTipoComponente1796000000000 implements MigrationInterface {
  name = 'CodigosPorTipoComponente1796000000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE [itam].[tipo_componente] ADD [prefijo_codigo] varchar(5) NULL,
      [ultimo_numero] int NOT NULL CONSTRAINT [DF_tipo_componente_ultimo_numero] DEFAULT 0`);

    for (const [codigo, prefijo] of Object.entries(PREFIJOS_INICIALES)) {
      await q.query(`UPDATE [itam].[tipo_componente] SET [prefijo_codigo] = @0 WHERE [codigo] = @1`, [prefijo, codigo]);
    }
    await q.query(`UPDATE [itam].[tipo_componente] SET [prefijo_codigo] = UPPER(LEFT([codigo], 3)) WHERE [prefijo_codigo] IS NULL`);
    const [{ repetidos }] = await q.query(
      `SELECT COUNT(*) AS repetidos FROM (SELECT [prefijo_codigo] FROM [itam].[tipo_componente] GROUP BY [prefijo_codigo] HAVING COUNT(*) > 1) r`,
    );
    if (repetidos > 0) throw new Error('Hay tipos de componente con el mismo prefijo de código: asígnales prefijos distintos antes de migrar.');

    await q.query(`ALTER TABLE [itam].[tipo_componente] ALTER COLUMN [prefijo_codigo] varchar(5) NOT NULL`);
    await q.query(`CREATE UNIQUE INDEX [UQ_tipo_componente_prefijo] ON [itam].[tipo_componente] ([prefijo_codigo])`);
    await q.query(`ALTER TABLE [itam].[tipo_componente] ADD CONSTRAINT [CK_tipo_componente_prefijo]
      CHECK (LEN([prefijo_codigo]) BETWEEN 2 AND 5 AND [prefijo_codigo] COLLATE Latin1_General_BIN NOT LIKE '%[^A-Z]%')`);

    // Recodifica en orden de alta, por tipo. El historial conserva el código anterior.
    // Un solo lote: el controlador ejecuta cada consulta con parámetros en su propio ámbito (sp_executesql),
    // así que la tabla de trabajo no puede compartirse entre consultas.
    // Correlativo con ceros a la izquierda (mínimo DIGITOS dígitos; nunca se trunca si hay más).
    await q.query(`
      DECLARE @r TABLE ([id] uniqueidentifier PRIMARY KEY, [anterior] varchar(32), [nuevo] varchar(32));
      WITH n AS (
        SELECT c.[id], c.[codigo], t.[prefijo_codigo],
               CAST(ROW_NUMBER() OVER (PARTITION BY c.[tipo_componente_id] ORDER BY c.[creado_en], c.[codigo]) AS varchar(10)) AS [num]
        FROM [itam].[componente] c JOIN [itam].[tipo_componente] t ON t.[id] = c.[tipo_componente_id]
      )
      INSERT INTO @r ([id], [anterior], [nuevo])
      SELECT [id], [codigo], CONCAT([prefijo_codigo], IIF(LEN([num]) >= ${DIGITOS}, [num], RIGHT(REPLICATE('0', ${DIGITOS}) + [num], ${DIGITOS})))
      FROM n;

      INSERT INTO [itam].[movimiento] ([id], [creado_por], [entidad], [entidad_id], [fecha], [tipo], [descripcion], [detalle], [usuario_nombre])
      SELECT NEWID(), NULL, 'COMPONENTE', r.[id], SYSUTCDATETIME(), 'EDICION',
             CONCAT(N'Código: ', r.[anterior], N' → ', r.[nuevo], N' (código por tipo de componente)'),
             (SELECT 'codigo' AS campo, r.[anterior] AS anterior, r.[nuevo] AS nuevo, @0 AS origen FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
             N'Sistema'
      FROM @r r;

      UPDATE c SET c.[codigo] = r.[nuevo], c.[version] = c.[version] + 1
      FROM [itam].[componente] c JOIN @r r ON r.[id] = c.[id];

      UPDATE t SET t.[ultimo_numero] = (SELECT COUNT(*) FROM [itam].[componente] c WHERE c.[tipo_componente_id] = t.[id])
      FROM [itam].[tipo_componente] t;`, [ORIGEN_RECODIFICACION]);

    await q.query(`ALTER TABLE [itam].[organizacion_config] DROP COLUMN [prefijo_componente]`);
    await q.query(`DROP SEQUENCE [itam].[seq_componente]`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE [itam].[organizacion_config] ADD [prefijo_componente] varchar(12) NOT NULL
      CONSTRAINT [DF_tmp_prefijo_componente] DEFAULT 'C-'`);
    await q.query(`ALTER TABLE [itam].[organizacion_config] DROP CONSTRAINT [DF_tmp_prefijo_componente]`);

    // Restaura los códigos anteriores guardados en el historial.
    await q.query(`
      UPDATE c SET c.[codigo] = JSON_VALUE(m.[detalle], '$.anterior'), c.[version] = c.[version] + 1
      FROM [itam].[componente] c
      JOIN [itam].[movimiento] m ON m.[entidad] = 'COMPONENTE' AND m.[entidad_id] = c.[id]
      WHERE JSON_VALUE(m.[detalle], '$.origen') = @0`, [ORIGEN_RECODIFICACION]);

    // Los componentes creados después de la migración reciben un código con el prefijo global.
    const ultimoGlobal = `
      SELECT ISNULL(MAX(TRY_CAST(SUBSTRING(c.[codigo], LEN(o.[prefijo_componente]) + 1, 20) AS int)), 0) AS ultimo
      FROM [itam].[componente] c CROSS JOIN [itam].[organizacion_config] o
      WHERE o.[id] = 1 AND c.[codigo] LIKE o.[prefijo_componente] + '%'`;
    const siguiente = Number((await q.query(ultimoGlobal))[0].ultimo) + 1;
    await q.query(`
      UPDATE c SET c.[codigo] = CONCAT(o.[prefijo_componente], RIGHT(REPLICATE('0', o.[digitos_codigo]) + CAST(n.[fila] + @0 - 1 AS varchar(10)), o.[digitos_codigo])),
                   c.[version] = c.[version] + 1
      FROM [itam].[componente] c
      JOIN (SELECT x.[id], ROW_NUMBER() OVER (ORDER BY x.[creado_en], x.[codigo]) AS [fila]
            FROM [itam].[componente] x
            WHERE NOT EXISTS (SELECT 1 FROM [itam].[movimiento] m WHERE m.[entidad_id] = x.[id] AND JSON_VALUE(m.[detalle], '$.origen') = @1)) n
        ON n.[id] = c.[id]
      CROSS JOIN [itam].[organizacion_config] o WHERE o.[id] = 1`, [siguiente, ORIGEN_RECODIFICACION]);
    const inicio = Number((await q.query(ultimoGlobal))[0].ultimo) + 1;
    await q.query(`CREATE SEQUENCE [itam].[seq_componente] AS int START WITH ${inicio} INCREMENT BY 1`);

    await q.query(`DELETE FROM [itam].[movimiento] WHERE [entidad] = 'COMPONENTE' AND JSON_VALUE([detalle], '$.origen') = @0`, [ORIGEN_RECODIFICACION]);
    await q.query(`ALTER TABLE [itam].[tipo_componente] DROP CONSTRAINT [CK_tipo_componente_prefijo]`);
    await q.query(`DROP INDEX [UQ_tipo_componente_prefijo] ON [itam].[tipo_componente]`);
    await q.query(`ALTER TABLE [itam].[tipo_componente] DROP CONSTRAINT [DF_tipo_componente_ultimo_numero]`);
    await q.query(`ALTER TABLE [itam].[tipo_componente] DROP COLUMN [prefijo_codigo], [ultimo_numero]`);
  }
}
