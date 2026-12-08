// Cliente Supabase compartilhado entre os módulos da Central.
// Mantém a variável global e também a propriedade window para verificações explícitas.
var supabaseClient = window.supabaseClient = window.supabase.createClient(
  window.RIVER_CONFIG.supabaseUrl,
  window.RIVER_CONFIG.supabaseKey
);
