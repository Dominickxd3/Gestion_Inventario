/**
 * DataSource para la CLI de TypeORM (migraciones). Usa el usuario de migraciones.
 *   npm run db:migrate      aplica las migraciones pendientes
 *   npm run db:check        falla si las entidades no coinciden con la base
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { cargarEnv } from '../common/archivo-env';
import { opcionesSqlServer } from './opciones';

cargarEnv();

export default new DataSource(opcionesSqlServer(process.env, 'migraciones'));
