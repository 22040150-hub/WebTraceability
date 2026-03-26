// archivo: testConnection.js
const { Client } = require('pg');

const client = new Client({
  user: 'mes',
  host: '10.218.2.251',
  database: 'postgres',
  password: 'M@rtinreaME$',
  port: 5432,
});

client.connect()
  .then(() => {
    console.log('✅ Conexión exitosa a PostgreSQL');
    return client.end();
  })
  .catch(err => {
    console.error('❌ Error al conectar:', err.message);
  });
