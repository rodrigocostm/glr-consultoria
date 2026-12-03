// Avisos operacionais legados: detalhes permanecem dentro da GLR.
// Mantém a assinatura usada pelos agentes, mas nunca distribui texto de lojas por push.
const { enviarAvisoEquipe } = require('./_push-equipe');
async function avisar(_sbSelect, _titulo, _corpo, tag) {
  return enviarAvisoEquipe({tag});
}
module.exports = { avisar };
