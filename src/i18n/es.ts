// Textos de la newsletter y del blog de akorda.
//
// Convenciones:
// - {clave} es un hueco que se rellena al pintar (fmt/around en ./index.ts).
// - Las claves que acaban en `Html` llevan marcado y se pintan tal cual: solo
//   texto propio, nunca datos de usuarios.

export const es = {
  meta: {
    htmlLang: 'es',
    ogLocale: 'es_ES',
    dateLocale: 'es-ES',
    rssTitle: 'Blog de akorda',
  },

  /** Piezas de los listados de textos (blog, newsletter, correos). */
  posts: {
    issue: 'N.º {n}',
    minutes: '{n} min',
    readingTime: '{n} min de lectura',
    /** Etiquetas honestas de longitud, de la más corta a la más larga (≤5, ≤10, ≤18, ≤28 min y más). */
    lengths: ['Nota', 'Texto', 'Ensayo', 'Tocho', 'Tocho con café'],
    countOne: '{n} texto',
    countMany: '{n} textos',
    by: 'Escribe {author}',
    onSite: 'en {site}',
  },

  categories: {
    emprender: 'Emprender',
    desarrollo: 'Desarrollo',
    ia: 'IA',
    automatizacion: 'Automatización',
    productividad: 'Productividad',
    'casos-de-uso': 'Casos de uso',
  },

  subscribe: {
    stamp: 'Newsletter de akorda',
    cadence: 'Poco y largo · gratis',
    title: 'Te lo mandamos al correo',
    pitch:
      'Lo que aprendemos construyendo software útil y montando una cooperativa desde dentro. Escriben Albert y Óscar, los socios. Sin embudos ni humo.',
    emailLabel: 'Tu email',
    placeholder: 'tu@email.com',
    honeypot: 'No rellenes esto',
    button: 'Suscribirme',
    sending: 'Enviando…',
    fine: 'Sin spam ni embudos. Baja con un clic.',
    privacy: 'Privacidad',
    done: 'Hecho. Revisa tu correo y confirma la suscripción (mira en spam si no llega).',
    offline: 'Sin conexión. Inténtalo otra vez.',
    failed: 'Algo ha fallado.',
    tooMany: 'Demasiados intentos. Prueba dentro de un rato.',
    tooLarge: 'Petición demasiado grande.',
    badForm: 'Formulario no válido.',
    badEmail: 'Ese email no parece válido.',
    sent: 'Te hemos enviado un correo para confirmar.',
    sendFailed: 'No hemos podido enviarte el correo de confirmación. Inténtalo de nuevo en un rato.',
  },

  /** Correos de alta (confirmación y bienvenida). */
  email: {
    masthead: 'Newsletter',
    archive: 'Archivo',
    unsubscribeLink: 'Darme de baja',
    unsubscribeRest: 'con un clic, sin preguntas.',
    confirmSubject: 'Confirma tu suscripción a la newsletter de akorda',
    confirmPreheader: 'Confirma tu dirección para empezar a recibir los textos.',
    confirmKicker: 'Confirmación de correo',
    confirmTitle: 'Un clic y estás dentro',
    confirmBodyHtml:
      'Alguien (con suerte, tú) ha pedido apuntarse a la newsletter de <strong>akorda</strong> con esta dirección. Confírmalo y te mandaremos los textos nuevos cuando salgan: no muy a menudo, pero enteros.',
    confirmButton: 'Confirmar suscripción →',
    confirmIgnore: 'Si no has sido tú, ignora este correo: sin confirmar no recibirás nada más.',
    confirmReason: 'Recibes este correo porque alguien escribió esta dirección en un formulario de la newsletter de akorda.',
    confirmTextIntro: 'Alguien (con suerte, tú) ha pedido apuntarse a la newsletter de akorda con esta dirección.\nConfírmalo aquí:',
    welcomeSubject: 'Bienvenido a la newsletter de akorda',
    welcomePreheader: 'Qué vas a recibir y quién escribe.',
    welcomeKicker: 'Suscripción confirmada',
    welcomeTitle: 'Ya estás dentro',
    welcomeBodyHtml: [
      'Gracias por suscribirte. akorda es una cooperativa de software de Valencia: somos Albert y Óscar, y hacemos software a medida y productos propios.',
      'Aquí te llegan los textos que escribimos los dos: construir software que sirva, la IA que funciona de verdad (y la que no) y cómo se monta una cooperativa desde dentro, con los errores incluidos. Cada texto llega entero a este correo, firmado por quien lo escribe. Sin embudos ni humo.',
      'Una cosa: <strong>responde a este correo</strong> cuando quieras. Nos llega a los dos y los leemos todos.',
    ],
    welcomeText: [
      'Gracias por suscribirte. akorda es una cooperativa de software de Valencia: somos Albert y Óscar, y hacemos software a medida y productos propios.',
      'Aquí te llegan los textos que escribimos los dos. Cada texto llega entero a este correo, firmado por quien lo escribe.',
      'Responde a este correo cuando quieras: nos llega a los dos.',
    ],
    signature: '— Albert y Óscar',
    welcomeLatest: 'Por si quieres empezar por algo',
    welcomeLatestNote: '',
    welcomeReason: 'Te llega porque acabas de confirmar tu suscripción a la newsletter de akorda.',
    unsubscribeText: 'Darme de baja: {url}',
  },
};

export type Dict = typeof es;
