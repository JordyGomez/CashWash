import { migratePostgres } from './database.js';
const url = process.env.MIGRATION_DATABASE_URL;
if (!url) throw new Error('Define MIGRATION_DATABASE_URL en un canal seguro; no usar credenciales de propietario en el runtime');
await migratePostgres(url);
console.log('Migración de plataforma aplicada');
