// Os detalhes do alerta só ficam na central autenticada da equipe.
const { enviarAvisoEquipe } = require('./_push-equipe');
async function avisar(_sbSelect, titulo, texto, tag, url) {
  return enviarAvisoEquipe({tag,url,titulo,texto});
}
module.exports = { avisar };
