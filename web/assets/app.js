// Capsule. Everything secret happens here, in the browser:
//   seal:  key = 32 random bytes; final = key, or SHA-256(key ‖ PBKDF2(passphrase))
//          blob = version ‖ flags ‖ salt ‖ IV ‖ AES-256-GCM(final, message, aad = version ‖ flags ‖ salt)
//          auth = SHA-256("capsule-auth-v1" ‖ final): a proof of the key, useless to decrypt
//          link = /c/<id>#<key>   (the fragment never leaves the browser)
//   open:  the server hands the blob over once, only against the matching auth.
'use strict';

// ---------------------------------------------------------------- i18n
const T = {
  'nav.how': ['How it works', 'Comment ça marche', 'Cómo funciona'],
  'nav.source': ['Source', 'Code source', 'Código'],
  'hero.kicker': ['Private words, delivered', 'Vos mots privés, livrés', 'Palabras privadas, entregadas'],
  'hero.claim': ['No app. No account. <em>One read.</em>', 'Sans appli. Sans compte. <em>Une lecture.</em>', 'Sin app. Sin cuenta. <em>Una lectura.</em>'],
  'hero.lede': ['Send a password, a code or a few private words through any chat or e-mail. The link opens once, then the secret is gone for good.',
    "Envoyez un mot de passe, un code ou quelques mots privés par n'importe quelle messagerie ou e-mail. Le lien s'ouvre une seule fois, puis le secret disparaît pour de bon.",
    'Envía una contraseña, un código o unas palabras privadas por cualquier chat o correo. El enlace se abre una sola vez y el secreto desaparece para siempre.'],
  'fact.aes': ['AES-256 in your browser', 'AES-256 dans votre navigateur', 'AES-256 en tu navegador'],
  'fact.zk': ['zero knowledge', 'zéro connaissance', 'conocimiento cero'],
  'fact.os': ['open source', 'open source', 'código abierto'],
  'fact.eu': ['hosted in Europe', 'hébergé en Europe', 'alojado en Europa'],
  'seal.title': ['Seal a capsule', 'Scellez une capsule', 'Sella una cápsula'],
  'seal.step': ['step 1 / 2', 'étape 1 / 2', 'paso 1 / 2'],
  'seal.label': ['Your secret', 'Votre secret', 'Tu secreto'],
  'seal.ph': ['Wi-Fi: Penthouse-42 / password: m00nlight-Express', 'Wi-Fi : Penthouse-42 / mot de passe : m00nlight-Express', 'Wi-Fi: Penthouse-42 / contraseña: m00nlight-Express'],
  'ttl.1h': ['1 hour', '1 heure', '1 hora'], 'ttl.1d': ['1 day', '1 jour', '1 día'], 'ttl.7d': ['7 days', '7 jours', '7 días'],
  'seal.pp': ['Add a passphrase', 'Ajouter une phrase secrète', 'Añadir una contraseña'],
  'seal.ppph': ['Passphrase (4 characters or more)', 'Phrase secrète (4 caractères ou plus)', 'Contraseña (4 caracteres o más)'],
  'seal.pphint': ['Tell the recipient the passphrase another way: a call, a text, in person.', 'Donnez la phrase secrète au destinataire par un autre moyen : un appel, un SMS, de vive voix.', 'Da la contraseña al destinatario por otra vía: una llamada, un SMS, en persona.'],
  'seal.go': ['Seal & send', 'Sceller et envoyer', 'Sellar y enviar'],
  'seal.busy': ['Sealing…', 'Scellement…', 'Sellando…'],
  'seal.note': ['Locked in your browser. The key lives in the link after the <code>#</code>, which never reaches our server.',
    "Verrouillé dans votre navigateur. La clé vit dans le lien, après le <code>#</code>, qui n'atteint jamais notre serveur.",
    'Cerrado en tu navegador. La clave vive en el enlace, después del <code>#</code>, que nunca llega a nuestro servidor.'],
  'err.empty': ['Write a secret first.', "Écrivez d'abord un secret.", 'Escribe primero un secreto.'],
  'err.pp': ['The passphrase needs 4 characters or more.', 'La phrase secrète doit faire 4 caractères ou plus.', 'La contraseña necesita 4 caracteres o más.'],
  'err.slow': ['Too many capsules in a short time. Try again in a while.', 'Trop de capsules en peu de temps. Réessayez dans un moment.', 'Demasiadas cápsulas en poco tiempo. Inténtalo más tarde.'],
  'err.net': ['Something went wrong. Nothing was sent; try again.', "Quelque chose s'est mal passé. Rien n'a été envoyé ; réessayez.", 'Algo ha salido mal. No se ha enviado nada; inténtalo de nuevo.'],
  'err.crypto': ['This browser cannot encrypt here. Use an up-to-date browser over HTTPS.', 'Ce navigateur ne peut pas chiffrer ici. Utilisez un navigateur à jour, en HTTPS.', 'Este navegador no puede cifrar aquí. Usa un navegador actualizado, con HTTPS.'],
  'sent.title': ['On its way', 'En route', 'En camino'],
  'sent.step': ['step 2 / 2', 'étape 2 / 2', 'paso 2 / 2'],
  'sent.label': ['Share this link with one person', 'Partagez ce lien avec une seule personne', 'Comparte este enlace con una sola persona'],
  'sent.pp': ['Protected by a passphrase: send it separately.', 'Protégée par une phrase secrète : envoyez-la à part.', 'Protegida con una contraseña: envíala por separado.'],
  'sent.again': ['Seal another', 'En sceller une autre', 'Sellar otra'],
  'copy': ['Copy', 'Copier', 'Copiar'], 'copied': ['Copied', 'Copié', 'Copiado'],
  'st.status': ['status', 'état', 'estado'], 'st.expires': ['expires', 'expire', 'caduca'],
  'st.sealed': ['Sealed, unread', 'Scellée, non lue', 'Sellada, sin leer'],
  'st.opened': ['Opened', 'Ouverte', 'Abierta'],
  'st.burned': ['Destroyed (wrong passphrase)', 'Détruite (mauvaise phrase)', 'Destruida (contraseña incorrecta)'],
  'st.gone': ['Unknown', 'Introuvable', 'Desconocida'],
  'arr.title': ['A capsule for you', 'Une capsule pour vous', 'Una cápsula para ti'],
  'arr.pplabel': ['This capsule is protected by a passphrase', 'Cette capsule est protégée par une phrase secrète', 'Esta cápsula está protegida con una contraseña'],
  'arr.warn': ['Opening it destroys it. Nobody, not even us, can read it again.', "L'ouvrir la détruit. Personne, pas même nous, ne pourra la relire.", 'Abrirla la destruye. Nadie, ni siquiera nosotros, podrá volver a leerla.'],
  'arr.go': ['Open the capsule', 'Ouvrir la capsule', 'Abrir la cápsula'],
  'arr.busy': ['Opening…', 'Ouverture…', 'Abriendo…'],
  'arr.sealed': ['sealed {t}', 'scellée {t}', 'sellada {t}'],
  'err.wrongpp': ['Wrong passphrase. {n} tries left before the capsule is destroyed.', 'Mauvaise phrase secrète. Encore {n} essais avant la destruction de la capsule.', 'Contraseña incorrecta. Quedan {n} intentos antes de que se destruya la cápsula.'],
  'err.badkey': ['This link has been altered: its key does not match the capsule. Ask the sender for the exact link.', "Ce lien a été modifié : sa clé ne correspond pas à la capsule. Demandez le lien exact à l'expéditeur.", 'Este enlace se ha alterado: su clave no corresponde a la cápsula. Pide el enlace exacto al remitente.'],
  'err.needpp': ['Enter the passphrase the sender gave you.', "Entrez la phrase secrète que l'expéditeur vous a donnée.", 'Escribe la contraseña que te dio el remitente.'],
  'err.decrypt': ['The capsule was opened but could not be decrypted: the link was probably altered. It is now destroyed.', "La capsule a été ouverte mais n'a pas pu être déchiffrée : le lien a sans doute été modifié. Elle est maintenant détruite.", 'La cápsula se ha abierto, pero no se ha podido descifrar: probablemente el enlace se ha alterado. Ahora está destruida.'],
  'arr.sender': ['<b>Capsule cannot know who sent this.</b> Trust it only as much as the message that brought you the link. Capsule never asks you to log in, pay or install anything.',
    "<b>Capsule ne peut pas savoir qui vous l'envoie.</b> Faites-lui confiance autant qu'au message qui vous a apporté le lien, pas plus. Capsule ne vous demandera jamais de vous connecter, de payer ou d'installer quoi que ce soit.",
    '<b>Capsule no puede saber quién te lo envía.</b> Confía en él tanto como en el mensaje que te ha traído el enlace, no más. Capsule nunca te pedirá iniciar sesión, pagar ni instalar nada.'],
  'al.hidden': ['This message contained invisible characters, which can disguise text. They are shown here as ⟦U+…⟧.', 'Ce message contenait des caractères invisibles, qui peuvent maquiller un texte. Ils sont affichés ici sous la forme ⟦U+…⟧.', 'Este mensaje contenía caracteres invisibles, que pueden disfrazar un texto. Se muestran aquí como ⟦U+…⟧.'],
  'al.link': ['This message contains a web address. It is not clickable on purpose: check where it really leads before you type anything there.', "Ce message contient une adresse web. Elle n'est volontairement pas cliquable : vérifiez où elle mène vraiment avant d'y saisir quoi que ce soit.", 'Este mensaje contiene una dirección web. A propósito no se puede pulsar: comprueba adónde lleva de verdad antes de escribir nada allí.'],
  'op.tag': ['Destroyed', 'Détruite', 'Destruida'],
  'op.copy': ['Copy the secret', 'Copier le secret', 'Copiar el secreto'],
  'op.note': ['This was its only reading. Copy what you need now: this page is the last place it exists.', "C'était sa seule lecture. Copiez ce dont vous avez besoin maintenant : cette page est le dernier endroit où il existe.", 'Era su única lectura. Copia ahora lo que necesites: esta página es el último lugar donde existe.'],
  'gone.title': ['Nothing to open', 'Rien à ouvrir', 'Nada que abrir'],
  'gone.opened': ['This capsule has already been opened{t}. It no longer exists anywhere.', 'Cette capsule a déjà été ouverte{t}. Elle n\'existe plus nulle part.', 'Esta cápsula ya se abrió{t}. Ya no existe en ningún sitio.'],
  'gone.burned': ['This capsule was destroyed after too many wrong passphrases.', 'Cette capsule a été détruite après trop de mauvaises phrases secrètes.', 'Esta cápsula se ha destruido tras demasiadas contraseñas incorrectas.'],
  'gone.gone': ['This capsule does not exist, or its time ran out.', "Cette capsule n'existe pas, ou son délai est écoulé.", 'Esta cápsula no existe, o su plazo ha vencido.'],
  'gone.nokey': ['This link is incomplete: the key after the # is missing. Ask the sender for the whole link. The capsule has not been opened.', "Ce lien est incomplet : la clé après le # manque. Demandez le lien complet à l'expéditeur. La capsule n'a pas été ouverte.", 'Este enlace está incompleto: falta la clave después del #. Pide el enlace completo al remitente. La cápsula no se ha abierto.'],
  'gone.new': ['Seal your own capsule', 'Scellez votre propre capsule', 'Sella tu propia cápsula'],
  'c1.t': ['Sealed here', 'Scellé ici', 'Sellado aquí'],
  'c1.p': ['Your browser locks the message with a key it makes on the spot.', "Votre navigateur verrouille le message avec une clé qu'il fabrique sur place.", 'Tu navegador cierra el mensaje con una llave que crea al momento.'],
  'c2.t': ['Carried blind', "Transporté à l'aveugle", 'Transportado a ciegas'],
  'c2.p': ['We hold only a locked box. The key rides in the link, never on our server.', "Nous ne gardons qu'une boîte fermée. La clé voyage dans le lien, jamais sur notre serveur.", 'Solo guardamos una caja cerrada. La llave viaja en el enlace, nunca en nuestro servidor.'],
  'c3.t': ['Read once', 'Lu une fois', 'Leído una vez'],
  'c3.p': ['The first opening deletes it in the same instant. A second visitor finds nothing.', "La première ouverture l'efface au même instant. Un second visiteur ne trouve rien.", 'La primera apertura lo borra en el mismo instante. Un segundo visitante no encuentra nada.'],
  'n.kicker': ['In plain words', 'En clair', 'En palabras sencillas'],
  'n.title': ['What we keep: nothing we can read.', "Ce qu'on garde : rien qu'on puisse lire.", 'Lo que guardamos: nada que podamos leer.'],
  'n.lede': ['Think of a capsule as a locked box. You keep the key; we only ever carry the box.', 'Imaginez une capsule comme une boîte fermée à clé. Vous gardez la clé ; nous ne transportons que la boîte.', 'Imagina una cápsula como una caja cerrada con llave. Tú guardas la llave; nosotros solo llevamos la caja.'],
  'n1.t': ['Your browser locks it', 'Votre navigateur la ferme', 'Tu navegador la cierra'],
  'n1.p': ['Before anything leaves your screen, your browser scrambles the message into gibberish. Only one key can turn it back into words, and your browser makes that key on the spot.',
    "Avant que quoi que ce soit ne quitte votre écran, votre navigateur brouille le message en charabia. Une seule clé peut le remettre en mots, et c'est votre navigateur qui la fabrique, sur place.",
    'Antes de que nada salga de tu pantalla, tu navegador convierte el mensaje en un galimatías. Solo una llave puede devolverlo a palabras, y tu navegador la crea al momento.'],
  'n2.t': ['The key stays in the link', 'La clé reste dans le lien', 'La llave se queda en el enlace'],
  'n2.p': ['The key is written into the link itself, after the # sign. Browsers never send that part of a link to any website, ours included. So we receive the locked box, never the key.',
    "La clé est écrite dans le lien lui-même, après le signe #. Les navigateurs n'envoient jamais cette partie d'un lien à aucun site, le nôtre compris. Nous recevons donc la boîte fermée, jamais la clé.",
    'La llave va escrita en el propio enlace, después del signo #. Los navegadores nunca envían esa parte de un enlace a ningún sitio web, tampoco al nuestro. Así que recibimos la caja cerrada, nunca la llave.'],
  'n3.t': ['We store a box we cannot open', 'Nous gardons une boîte impossible à ouvrir', 'Guardamos una caja que no podemos abrir'],
  'n3.p': ['On our side there is only scrambled data. No key, no way to read it. Not for us, not for a hacker, not for anyone who might demand it from us.',
    "De notre côté, il n'y a que des données brouillées. Pas de clé, aucun moyen de les lire. Ni pour nous, ni pour un pirate, ni pour quiconque viendrait nous les réclamer.",
    'De nuestro lado solo hay datos revueltos. Sin llave, no hay forma de leerlos. Ni nosotros, ni un pirata, ni nadie que nos los exija.'],
  'n4.t': ['Opened once, then erased', 'Ouverte une fois, puis effacée', 'Abierta una vez y luego borrada'],
  'n4.p': ['When someone opens the link, we hand over the box and delete it in the same instant. If nobody opens it, it is deleted when its time runs out. There is no copy and no recycle bin.',
    "Quand quelqu'un ouvre le lien, nous remettons la boîte et l'effaçons au même instant. Si personne ne l'ouvre, elle est effacée à la fin de son délai. Il n'y a ni copie ni corbeille.",
    'Cuando alguien abre el enlace, entregamos la caja y la borramos en el mismo instante. Si nadie la abre, se borra cuando se acaba su plazo. No hay copia ni papelera.'],
  'n5.t': ['Nothing about you', 'Rien sur vous', 'Nada sobre ti'],
  'n5.p': ['No account, no e-mail address, no phone number, no cookies, no ads, no tracking. We do not keep logs of who sends or opens a capsule.',
    "Pas de compte, pas d'adresse e-mail, pas de numéro de téléphone, pas de cookies, pas de pub, pas de pistage. Nous ne gardons aucune trace de qui envoie ou ouvre une capsule.",
    'Sin cuenta, sin correo, sin número de teléfono, sin cookies, sin anuncios, sin rastreo. No guardamos registros de quién envía o abre una cápsula.'],
  'n6.t': ["Don't take our word for it", 'Ne nous croyez pas sur parole', 'No te fíes solo de nuestra palabra'],
  'n6.p': ['All the code is public. Anyone can check that the page you use does exactly what is written here, and nothing more.',
    'Tout le code est public. Chacun peut vérifier que la page que vous utilisez fait exactement ce qui est écrit ici, et rien de plus.',
    'Todo el código es público. Cualquiera puede comprobar que la página que usas hace exactamente lo que dice aquí, y nada más.'],
  'n.honest': ['<b>One honest limit:</b> once the message is open, the person reading it can copy it or take a photo. Capsule makes sure the secret is not left lying around; it cannot stop the reader from writing it down.',
    '<b>Une limite, en toute honnêteté :</b> une fois le message ouvert, la personne qui le lit peut le copier ou le prendre en photo. Capsule garantit que le secret ne traîne nulle part ; elle ne peut pas empêcher le lecteur de le noter.',
    '<b>Un límite, con toda honestidad:</b> una vez abierto el mensaje, quien lo lee puede copiarlo o hacerle una foto. Capsule se asegura de que el secreto no quede por ahí; no puede impedir que el lector lo apunte.'],
  'vs.title': ['Keep your usual apps.<br><em>Just send the link through them.</em>', 'Gardez votre messagerie.<br><em>Envoyez simplement le lien avec.</em>', 'Sigue con tus apps de siempre.<br><em>Solo tienes que enviar el enlace por ellas.</em>'],
  'vs.1': ['Works with anyone: e-mail, Slack, Teams, a ticket, a text. Nobody installs anything.', "Marche avec tout le monde : e-mail, Slack, Teams, un ticket, un SMS. Personne n'installe rien.", 'Funciona con cualquiera: correo, Slack, Teams, un ticket, un SMS. Nadie instala nada.'],
  'vs.2': ['Keeps passwords out of chat history, inboxes and backups you do not control.', 'Garde les mots de passe hors des historiques, des boîtes mail et des sauvegardes que vous ne contrôlez pas.', 'Mantiene las contraseñas fuera de historiales, bandejas de entrada y copias de seguridad que no controlas.'],
  'vs.3': ['No phone number, no account, no address book. Nobody learns who wrote to whom.', "Pas de numéro, pas de compte, pas de carnet d'adresses. Personne ne sait qui a écrit à qui.", 'Sin número, sin cuenta, sin agenda. Nadie sabe quién escribe a quién.'],
  'vs.4': ['Open source and verifiable: what runs in your browser is what is in the repository.', 'Open source et vérifiable : ce qui tourne dans votre navigateur est ce qui est dans le dépôt.', 'Código abierto y verificable: lo que se ejecuta en tu navegador es lo que hay en el repositorio.'],
  'sent.title.opened': ['Delivered', 'Livrée', 'Entregada'],
  'sent.title.burned': ['Destroyed', 'Détruite', 'Destruida'],
  'sent.title.gone': ['Unknown', 'Introuvable', 'Desconocida'],
  'sent.title.expired': ['Expired', 'Expirée', 'Caducada'],
  'rcpt.title': ['Receipt', 'Suivi', 'Seguimiento'],
  'rcpt.label': ['Your tracking link: keep it to yourself', 'Votre lien de suivi : gardez-le pour vous', 'Tu enlace de seguimiento: guárdalo para ti'],
  'rcpt.hint': ['It cannot open the secret: it only tells you whether it was opened, and when. Bookmark it to check later.',
    "Il ne permet pas d'ouvrir le secret : seulement de savoir s'il a été ouvert, et quand. Mettez-le en favori pour vérifier plus tard.",
    'No permite abrir el secreto: solo saber si se ha abierto, y cuándo. Guárdalo en marcadores para comprobarlo más tarde.'],
  'st.expired': ['Expired, unread', 'Expirée, non lue', 'Caducada, sin leer'],
  'done.expired': ['Nobody opened it in time: it was erased unread.', "Personne ne l'a ouverte à temps : elle a été effacée sans être lue.", 'Nadie la ha abierto a tiempo: se ha borrado sin leerse.'],
  'done.watch': ['Opened when your recipient says they received nothing? Someone else read it: change that secret now.',
    "Ouverte alors que votre destinataire dit n'avoir rien reçu ? Quelqu'un d'autre l'a lue : changez ce secret tout de suite.",
    '¿Abierta cuando tu destinatario dice no haber recibido nada? Otra persona la ha leído: cambia ese secreto ahora mismo.'],
  'done.opened': ['Your capsule has been opened and erased. The link no longer leads anywhere, there is nothing left to share.', "Votre capsule a été ouverte puis effacée. Le lien ne mène plus nulle part : il n'y a plus rien à partager.", 'Tu cápsula se ha abierto y borrado. El enlace ya no lleva a ninguna parte: no queda nada que compartir.'],
  'done.burned': ['Too many wrong passphrases: the capsule destroyed itself unread.', "Trop de mauvaises phrases secrètes : la capsule s'est détruite sans être lue.", 'Demasiadas contraseñas erróneas: la cápsula se ha destruido sin leerse.'],
  'done.gone': ['This tracking link matches no capsule, or its receipt was erased (a week after the capsule could last be opened).',
    "Ce lien de suivi ne correspond à aucune capsule, ou son reçu a été effacé (une semaine après la dernière ouverture possible).",
    'Este enlace de seguimiento no corresponde a ninguna cápsula, o su recibo se ha borrado (una semana después de la última apertura posible).'],
  'launch.title': ['Liftoff', 'Décollage', 'Despegue'],
  'launch.sub': ['sealed · encrypted', 'scellée · chiffrée', 'sellada · cifrada'],
  'cmp.kicker': ['Capsule or your messaging app?', 'Capsule ou votre messagerie ?', '¿Capsule o tu app de mensajería?'],
  'cmp.title': ['Encrypted is not the same as forgotten.', 'Chiffré ne veut pas dire oublié.', 'Cifrado no significa olvidado.'],
  'cmp.lede': ['End-to-end encryption protects what you say. It does not erase it, and it does not hide that you said it.', "Le chiffrement de bout en bout protège ce que vous dites. Il ne l'efface pas, et il ne cache pas que vous l'avez dit.", 'El cifrado de extremo a extremo protege lo que dices. No lo borra, y no oculta que lo has dicho.'],
  'cmp.h1': ['A messaging app', 'Une messagerie', 'Una app de mensajería'],
  'cmp.r1': ['Your message, once read', 'Votre message, une fois lu', 'Tu mensaje, una vez leído'],
  'cmp.r1a': ['Stays in the conversation, on both phones and in their backups', 'Reste dans la conversation, sur les deux téléphones et dans leurs sauvegardes', 'Se queda en la conversación, en los dos móviles y en sus copias de seguridad'],
  'cmp.r1b': ['Erased the second it is read', "Effacé à la seconde où il est lu", 'Borrado en el segundo en que se lee'],
  'cmp.r2': ['Who you are', 'Qui vous êtes', 'Quién eres'],
  'cmp.r2a': ['Your phone number, your contacts', 'Votre numéro, vos contacts', 'Tu número, tus contactos'],
  'cmp.r2b': ['Nothing: no account, no number', 'Rien : ni compte, ni numéro', 'Nada: ni cuenta, ni número'],
  'cmp.r3': ['Who wrote to whom, and when', 'Qui a écrit à qui, et quand', 'Quién escribe a quién, y cuándo'],
  'cmp.r3a': ['Known to the service', 'Connu du service', 'Lo sabe el servicio'],
  'cmp.r3b': ['Recorded nowhere', 'Enregistré nulle part', 'No se registra en ningún sitio'],
  'cmp.r4': ['What it takes', 'Ce qu\'il faut', 'Lo que hace falta'],
  'cmp.r4a': ['The same app on both sides', 'La même appli des deux côtés', 'La misma app en los dos lados'],
  'cmp.r1t': ['Stays on both phones until someone deletes it', "Reste sur les deux téléphones tant qu'on ne l'efface pas", 'Se queda en los dos móviles mientras nadie lo borre'],
  'cmp.r2t': ['A random ID, no number needed', 'Un identifiant aléatoire, sans numéro', 'Un identificador aleatorio, sin número'],
  'cmp.r3t': ['Seen to deliver, then deleted, it says', 'Vu pour livrer, puis effacé, selon lui', 'Lo ve para entregarlo y luego lo borra, según dice'],
  'cmp.r4t': ['Threema on both sides, paid', 'Threema des deux côtés, payant', 'Threema en los dos lados, de pago'],
  'cmp.combo': ['<b>Best of both:</b> a Capsule link sent through Threema. The channel says nothing about you, and the secret does not linger in the history.',
    "<b>Le meilleur des deux :</b> un lien Capsule envoyé par Threema. Le canal ne dit rien de vous, et le secret ne traîne pas dans l'historique.",
    '<b>Lo mejor de los dos:</b> un enlace de Capsule enviado por Threema. El canal no dice nada de ti, y el secreto no se queda en el historial.'],
  'cmp.r4b': ['A link, sent through any app', "Un lien, envoyé par n'importe quelle appli", 'Un enlace, enviado por cualquier app'],
  'nt.kicker': ['No trackers', 'Aucun traceur', 'Sin rastreadores'],
  'nt.title': ["Don't believe it. Count it.", 'Ne nous croyez pas. Comptez.', 'No te lo creas. Haz la cuenta.'],
  'nt.lede': ['This page loads nothing from anywhere else: no analytics, no ads, no social buttons, not even fonts from Google. Our security policy forbids it outright, so not even a mistake on our side could add one.',
    "Cette page ne charge rien depuis ailleurs : ni statistiques, ni pub, ni boutons de réseaux sociaux, pas même des polices de Google. Notre politique de sécurité l'interdit purement et simplement : même une erreur de notre part ne pourrait pas en ajouter.",
    'Esta página no carga nada de ningún otro sitio: ni analíticas, ni anuncios, ni botones de redes sociales, ni siquiera fuentes de Google. Nuestra política de seguridad lo prohíbe de raíz: ni un error nuestro podría añadir uno.'],
  'nt.how': ["Check it yourself: open your browser's developer tools, Network tab, and reload. Every line comes from this site.", "Vérifiez vous-même : ouvrez les outils de développement de votre navigateur, onglet Réseau, et rechargez. Chaque ligne vient de ce site.", 'Compruébalo tú mismo: abre las herramientas de desarrollo del navegador, pestaña Red, y recarga. Cada línea viene de este sitio.'],
  'nt.m1': ['cookies', 'cookie', 'cookies'],
  'nt.m2': ['requests to other sites', 'requête vers un autre site', 'peticiones a otros sitios'],
  'nt.m3': ['items stored in your browser', 'donnée stockée dans votre navigateur', 'datos guardados en tu navegador'],
  'nt.live': ['Measured live by your browser, on this page.', 'Mesuré en direct par votre navigateur, sur cette page.', 'Medido en directo por tu navegador, en esta página.'],
  'seen.kicker': ['What others still see', 'Ce que les autres voient encore', 'Lo que otros aún ven'],
  'seen.title': ['Locked is not invisible.', "Verrouillé n'est pas invisible.", 'Cerrado no es invisible.'],
  'seen.lede': ['Capsule protects what you say. Around it, some traces remain. Here they are, so you can decide.',
    'Capsule protège ce que vous dites. Autour, quelques traces restent. Les voici, pour que vous décidiez en connaissance de cause.',
    'Capsule protege lo que dices. Alrededor quedan algunas huellas. Aquí están, para que decidas con conocimiento de causa.'],
  'seen.1t': ['Your messaging app', 'Votre messagerie', 'Tu app de mensajería'],
  'seen.1': ['Knows you wrote to someone, and when. If it is end-to-end encrypted, it does not see the link. But the link stays in the conversation and its backups until it is opened.',
    "Sait que vous avez écrit à quelqu'un, et quand. Si elle est chiffrée de bout en bout, elle ne voit pas le lien. Mais le lien reste dans la conversation et ses sauvegardes tant qu'il n'est pas ouvert.",
    'Sabe que has escrito a alguien, y cuándo. Si está cifrada de extremo a extremo, no ve el enlace. Pero el enlace se queda en la conversación y en sus copias de seguridad mientras no se abra.'],
  'seen.2t': ['Internet providers', "Les fournisseurs d'accès", 'Los proveedores de internet'],
  'seen.2': ["Yours and your recipient's see a connection to capsule.mesa.black, and when. Never the message, never the key. To hide that you use Capsule at all, use a VPN or Tor.",
    "Le vôtre et celui de votre destinataire voient une connexion à capsule.mesa.black, et quand. Jamais le message, jamais la clé. Pour cacher que vous utilisez Capsule, passez par un VPN ou Tor.",
    'El tuyo y el de tu destinatario ven una conexión a capsule.mesa.black, y cuándo. Nunca el mensaje, nunca la clave. Para ocultar que usas Capsule, usa una VPN o Tor.'],
  'seen.3t': ['Our server', 'Notre serveur', 'Nuestro servidor'],
  'seen.3': ['Sees your IP address for the length of the connection, like any website. It writes it nowhere: on that point you have to trust us. What your browser runs, though, can be checked: every version of this page is <a href="https://github.com/mesa-black/capsule#verify-what-your-browser-runs" target="_blank" rel="noopener">sealed and published</a>.',
    "Voit votre adresse IP le temps de la connexion, comme tout site. Il ne l'écrit nulle part : sur ce point, vous devez nous croire. Ce que votre navigateur exécute, en revanche, se vérifie : chaque version de cette page est <a href=\"https://github.com/mesa-black/capsule#verify-what-your-browser-runs\" target=\"_blank\" rel=\"noopener\">scellée et publiée</a>.",
    'Ve tu dirección IP mientras dura la conexión, como cualquier web. No la escribe en ningún sitio: en eso tienes que creernos. Lo que ejecuta tu navegador, en cambio, se puede comprobar: cada versión de esta página está <a href="https://github.com/mesa-black/capsule#verify-what-your-browser-runs" target="_blank" rel="noopener">sellada y publicada</a>.'],
  'seen.4t': ['Someone on the network', 'Quelqu\'un sur le réseau', 'Alguien en la red'],
  'seen.4': ['Reads nothing: TLS 1.3 with post-quantum key exchange, HTTPS enforced, certificates watched every morning. The real limit is elsewhere: a hacked server could send a modified page. That is true of all encryption done in a web page, and why ours is sealed.',
    "Ne lit rien : TLS 1.3 avec échange de clés post-quantique, HTTPS imposé, certificats surveillés chaque matin. La vraie limite est ailleurs : un serveur piraté pourrait envoyer une page modifiée. C'est vrai de tout chiffrement fait dans une page web, et c'est pourquoi la nôtre est scellée.",
    'No lee nada: TLS 1.3 con intercambio de claves poscuántico, HTTPS obligatorio, certificados vigilados cada mañana. El límite real está en otra parte: un servidor pirateado podría enviar una página modificada. Es así para todo cifrado hecho en una página web, y por eso la nuestra está sellada.'],
  'seen.so': ['<b>So:</b> send the passphrase through another channel, and keep your tracking link.',
    '<b>Donc :</b> envoyez la phrase secrète par un autre canal, et gardez votre lien de suivi.',
    '<b>Así que:</b> envía la contraseña por otro canal y guarda tu enlace de seguimiento.'],
  'lic.kicker': ['AGPL-3.0 licence', 'Licence AGPL-3.0', 'Licencia AGPL-3.0'],
  'lic.title': ['Open, and it stays open.', 'Ouvert, et ça le reste.', 'Abierto, y seguirá así.'],
  'lic.1': ["Anyone can read Capsule's code, check that it does what this page says, run their own copy, and improve it.",
    "Tout le monde peut lire le code de Capsule, vérifier qu'il fait bien ce que dit cette page, en héberger sa propre copie et l'améliorer.",
    'Cualquiera puede leer el código de Capsule, comprobar que hace lo que dice esta página, alojar su propia copia y mejorarlo.'],
  'lic.2': ['The AGPL adds one rule: whoever puts a modified version online must publish their changes too. No one can take Capsule, quietly add a tracker, and offer it to you as the same thing.',
    "L'AGPL ajoute une règle : quiconque met en ligne une version modifiée doit publier ses modifications. Personne ne peut reprendre Capsule, y glisser discrètement un traceur et vous la proposer comme si de rien n'était.",
    'La AGPL añade una regla: quien publique en línea una versión modificada debe publicar también sus cambios. Nadie puede coger Capsule, meterle un rastreador a escondidas y ofrecértela como si nada.'],
  'lic.3': ['It is a guarantee for you, not a constraint: the code you can audit is the code that runs.',
    "C'est une garantie pour vous, pas une contrainte : le code que vous pouvez auditer est celui qui tourne.",
    'Es una garantía para ti, no una restricción: el código que puedes auditar es el que se ejecuta.'],
  'lic.code': ['Read the code', 'Lire le code', 'Leer el código'],
  'lic.full': ['Full licence text', 'Texte complet de la licence', 'Texto completo de la licencia'],
  'lic.why': ['Why the AGPL (gnu.org)', "Pourquoi l'AGPL (gnu.org)", 'Por qué la AGPL (gnu.org)'],
  'foot.no': ['No account · No tracking · No cookies', 'Sans compte · Sans pistage · Sans cookies', 'Sin cuenta · Sin rastreo · Sin cookies'],
};
const FOOT = (() => {
  const a = (href, text) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
  const bm = a('https://mesa.black/services/', 'BlackMesa'), sab = a('https://github.com/mesa-black/sablier', 'Sablier'),
    fac = a('https://facteur.mesa.black/', 'Facteur'), ste = a('https://stellar.mesa.black/', 'Stellar'),
    reg = a('https://registre.mesa.black/', 'Registre'), obs = a('https://observatoire.mesa.black/', 'Observatoire'),
    gh = a('https://github.com/mesa-black/capsule', 'GitHub'), agpl = '<a href="#agpl">AGPL-3.0</a>';
  return [
    `Capsule is a ${bm} tool, like ${sab}, ${fac}, ${ste}, ${reg} and the ${obs}. Source code under the ${agpl} licence on ${gh}.`,
    `Capsule est un outil ${bm}, comme ${sab}, ${fac}, ${ste}, ${reg} et l'${obs}. Code source sous licence ${agpl} sur ${gh}.`,
    `Capsule es una herramienta ${bm}, como ${sab}, ${fac}, ${ste}, ${reg} y el ${obs}. Código fuente bajo licencia ${agpl} en ${gh}.`];
})();
T['foot.made'] = FOOT;

const LANGS = ['en', 'fr', 'es'];
let lang = 'en';
const t = (k, vars = {}) => {
  const row = T[k];
  let s = row ? (row[LANGS.indexOf(lang)] ?? row[0]) : k;
  for (const [n, v] of Object.entries(vars)) s = s.replace(`{${n}}`, v);
  return s;
};
function setLang(l) {
  lang = LANGS.includes(l) ? l : 'en';
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  // Only our own strings, never user content, go through innerHTML.
  for (const el of document.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  for (const el of document.querySelectorAll('[data-i18n-ph]')) el.placeholder = t(el.dataset.i18nPh);
  for (const b of document.querySelectorAll('[data-lang]')) b.setAttribute('aria-pressed', b.dataset.lang === lang);
  refreshDynamic();
}
let refreshDynamic = () => {};

// ---------------------------------------------------------------- helpers
const $ = (id) => document.getElementById(id);
const enc = new TextEncoder(), dec = new TextDecoder();
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));

const VERSION = 1, FLAG_PP = 1, PBKDF2_ITER = 600000;

async function finalKey(linkKey, passphrase, salt) {
  if (!passphrase) return linkKey;
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const pk = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' }, base, 256));
  return sha256(concat(linkKey, pk));
}
const trackOf = async (key) => b64u(await sha256(concat(enc.encode('capsule-track-v1'), key)));
const authOf = async (fk) => b64u(await sha256(concat(enc.encode('capsule-auth-v1'), fk)));
const aesKey = (raw, use) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [use]);

// The proof needs the salt, which sits in the blob the server only releases
// against the proof. So a passphrase capsule's salt is derived from the link
// key: no extra round trip, and still unique per capsule.
async function saltFor(linkKey) { return (await sha256(concat(enc.encode('capsule-salt-v1'), linkKey))).slice(0, 16); }

async function sealCapsule(message, passphrase) {
  const linkKey = rand(32), iv = rand(12);
  const salt = passphrase ? await saltFor(linkKey) : new Uint8Array(0);
  const header = concat(Uint8Array.of(VERSION, passphrase ? FLAG_PP : 0), salt);
  const fk = await finalKey(linkKey, passphrase, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header }, await aesKey(fk, 'encrypt'), enc.encode(message)));
  // A second, independent key for the sender's receipt: it proves nothing
  // about the capsule's key and opens nothing.
  const trackKey = rand(32);
  return { linkKey: b64u(linkKey), ct: b64u(concat(header, iv, ct)), auth: await authOf(fk),
    trackKey: b64u(trackKey), track: await trackOf(trackKey) };
}

async function proofFor(linkKeyB64, passphrase) {
  const linkKey = unb64u(linkKeyB64);
  const salt = passphrase ? await saltFor(linkKey) : new Uint8Array(0);
  const fk = await finalKey(linkKey, passphrase, salt);
  return { fk, auth: await authOf(fk) };
}

async function decrypt(blobB64, fk) {
  const blob = unb64u(blobB64);
  const version = blob[0], pp = blob[1] & FLAG_PP;
  if (version !== VERSION) throw new Error('version');
  const hlen = 2 + (pp ? 16 : 0);
  const header = blob.slice(0, hlen), iv = blob.slice(hlen, hlen + 12), ct = blob.slice(hlen + 12);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: header }, await aesKey(fk, 'decrypt'), ct);
  return dec.decode(pt);
}

// Invisible and direction-changing characters can make a text read
// differently from what it is (a reversed file name, a hidden word). They are
// made visible. Web addresses are flagged; nothing is ever made clickable.
const HIDDEN = /[\u00AD\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB]|\uDB40[\uDC00-\uDC7F]/g;
const ADDRESS = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|fr|es|de|eu|co|app|link|info|xyz|me|be|ch|uk)\b(?:\/\S*)?/i;
function inspect(raw) {
  let hidden = false;
  const text = raw.replace(HIDDEN, (c) => { hidden = true; return '⟦U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + '⟧'; });
  return { text, hidden, link: ADDRESS.test(text) };
}
if (typeof module !== 'undefined') module.exports = { inspect };

async function api(method, path, body) {
  const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  return { status: res.status, data };
}

function relTime(unixSeconds) {
  const diff = unixSeconds - Date.now() / 1000;
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  return rtf.format(Math.round(diff / 86400), 'day');
}

function show(view) {
  for (const id of ['v-seal', 'v-launch', 'v-sent', 'v-arrive', 'v-opened', 'v-gone']) $(id).hidden = id !== view;
}
function err(el, msg) { el.textContent = msg; el.hidden = !msg; }

// ---------------------------------------------------------------- sender
let sent = null; // { id, expires, url, passphrase, state, opened }
let ttl = 86400;
let pollTimer = null;

function renderSent() {
  if (!sent) return;
  $('link').value = sent.url; $('link').textContent = sent.url;
  $('sent-pp').hidden = !sent.passphrase;
  const st = $('st-state');
  st.className = sent.state === 'sealed' ? '' : sent.state === 'opened' ? 'opened' : 'gone';
  st.textContent = t('st.' + sent.state) + (sent.state === 'opened' && sent.opened ? ' · ' + relTime(sent.opened) : '');
  $('st-expires').textContent = sent.state === 'sealed' && sent.expires ? relTime(sent.expires) : '—';
  $('rlink').textContent = sent.receiptUrl || ''; $('receipt').hidden = !sent.receiptUrl || sent.state === 'gone';
  // Once the capsule is gone the link is useless: drop it, key included.
  const over = sent.state !== 'sealed';
  $('share').hidden = over || !sent.url; $('done').hidden = !over;
  $('sent-title').textContent = t(over ? 'sent.title.' + sent.state : sent.url ? 'sent.title' : 'rcpt.title');
  if (over) {
    $('done').textContent = t('done.' + sent.state) + (sent.state === 'opened' ? ' ' + t('done.watch') : '');
    sent.url = ''; $('link').textContent = '';
  }
}

async function poll() {
  if (!sent || sent.state !== 'sealed') return;
  const { status, data } = await api('POST', `/api/capsules/${sent.id}/receipt`, { key: sent.trackKey }).catch(() => ({}));
  if (status === 200 && data.state) { Object.assign(sent, { state: data.state, opened: data.opened, expires: data.expires || sent.expires }); renderSent(); }
}

// 3 · 2 · 1, ignition, liftoff: the capsule leaves, then the link appears.
function launchSequence() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
  const pad = $('pad'), n = $('countdown'), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  pad.className = 'pad'; n.textContent = '3'; show('v-launch');
  return (async () => {
    await wait(420); n.textContent = '2';
    await wait(420); n.textContent = '1'; pad.classList.add('ignite');
    await wait(420); n.textContent = ''; pad.classList.add('lift');
    await wait(1350);
  })();
}

function launch(fromEl) {
  const f = $('flight'), r = fromEl.getBoundingClientRect();
  f.animate([
    { opacity: 0, transform: `translate(${r.left + r.width / 2 - 45}px, ${r.top - 20}px) rotate(-28deg) scale(.6)` },
    { opacity: 1, offset: .1 },
    { opacity: 0, transform: `translate(${innerWidth * .95}px, -80px) rotate(-28deg) scale(.25)` },
  ], { duration: 1300, easing: 'cubic-bezier(.5,0,.75,.4)', fill: 'forwards' });
}

async function onSeal(e) {
  const btn = e.currentTarget, msg = $('msg').value, usePp = $('pp-on').checked, pp = usePp ? $('pp').value : '';
  err($('seal-err'), '');
  if (!msg.trim()) return err($('seal-err'), t('err.empty'));
  if (usePp && pp.length < 4) return err($('seal-err'), t('err.pp'));
  if (!window.isSecureContext || !crypto.subtle) return err($('seal-err'), t('err.crypto'));
  btn.disabled = true; const label = btn.querySelector('[data-i18n]'); label.textContent = t('seal.busy');
  try {
    const c = await sealCapsule(msg, pp);
    const { status, data } = await api('POST', '/api/capsules', { ct: c.ct, auth: c.auth, ttl, passphrase: !!pp, track: c.track });
    if (status === 429) return err($('seal-err'), t('err.slow'));
    if (status !== 201) return err($('seal-err'), t('err.net'));
    sent = { id: data.id, expires: data.expires, url: `${location.origin}/c/${data.id}#${c.linkKey}`, passphrase: !!pp, state: 'sealed',
      trackKey: c.trackKey, receiptUrl: `${location.origin}/r/${data.id}#${c.trackKey}` };
    $('msg').value = ''; $('pp').value = ''; updateCount();
    await launchSequence();
    show('v-sent'); renderSent();
    clearInterval(pollTimer); pollTimer = setInterval(poll, 10000);
  } catch {
    err($('seal-err'), t('err.net'));
  } finally {
    btn.disabled = false; label.textContent = t('seal.go');
  }
}

function updateCount() { $('count').textContent = `${$('msg').value.length} / 10000`; }

// ---------------------------------------------------------------- recipient
let incoming = null; // { id, key, meta }

function goneMessage(meta) {
  if (meta.state === 'opened') return t('gone.opened', { t: meta.opened ? ' ' + relTime(meta.opened) : '' });
  if (meta.state === 'burned') return t('gone.burned');
  return t('gone.gone');
}

async function arrive(id) {
  const key = location.hash.slice(1);
  if (!/^[A-Za-z0-9_-]{43}$/.test(key)) { incoming = { id, gone: 'nokey' }; show('v-gone'); refreshDynamic(); return; }
  const { status, data } = await api('GET', '/api/capsules/' + id).catch(() => ({}));
  if (status !== 200) { incoming = { id, key, meta: { state: 'gone' } }; show('v-gone'); refreshDynamic(); return; }
  incoming = { id, key, meta: data };
  if (data.state !== 'sealed') { show('v-gone'); refreshDynamic(); return; }
  $('open-pp-field').hidden = !data.passphrase;
  show('v-arrive'); refreshDynamic();
}

async function onOpen(e) {
  const btn = e.currentTarget, pp = incoming.meta.passphrase ? $('open-pp').value : '';
  err($('open-err'), '');
  if (incoming.meta.passphrase && !pp) return err($('open-err'), t('err.needpp'));
  if (!window.isSecureContext || !crypto.subtle) return err($('open-err'), t('err.crypto'));
  btn.disabled = true; btn.textContent = t('arr.busy');
  try {
    const { fk, auth } = await proofFor(incoming.key, pp);
    const { status, data } = await api('POST', `/api/capsules/${incoming.id}/open`, { auth });
    if (status === 403) {
      $('open-pp').value = '';
      return err($('open-err'), incoming.meta.passphrase ? t('err.wrongpp', { n: data.remaining }) : t('err.badkey'));
    }
    if (status === 410) { incoming.meta = { state: data.error === 'burned' ? 'burned' : 'gone' }; show('v-gone'); refreshDynamic(); return; }
    if (status === 429) return err($('open-err'), t('err.slow'));
    if (status !== 200) return err($('open-err'), t('err.net'));
    // From here the capsule no longer exists on the server. Drop the key
    // from the address bar and the history.
    history.replaceState(null, '', location.pathname);
    try {
      const { text, hidden, link } = inspect(await decrypt(data.ct, fk));
      $('secret').textContent = text; // textContent: shown as text, never parsed as HTML
      $('al-hidden').hidden = !hidden; $('al-link').hidden = !link;
      show('v-opened');
    } catch {
      incoming.meta = { state: 'gone' }; show('v-gone'); $('gone-msg').textContent = t('err.decrypt');
    }
  } catch {
    err($('open-err'), t('err.net'));
  } finally {
    btn.disabled = false; btn.textContent = t('arr.go');
  }
}

// ---------------------------------------------------------------- scenery
function drawCity() {
  const NS = 'http://www.w3.org/2000/svg', city = $('city'), rnd = (a, b) => a + Math.random() * (b - a);
  const el = (name, attrs) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  function tower(x, w, h, fill, lit, spire) {
    const g = el('g', {}), base = 600;
    g.appendChild(el('path', { fill, d: `M${x} ${base} V${base - h * .62} H${x + w * .12} V${base - h * .8} H${x + w * .26} V${base - h * .92} H${x + w * .74} V${base - h * .8} H${x + w * .88} V${base - h * .62} H${x + w} V${base} Z` }));
    if (spire) {
      const cx = x + w / 2;
      g.appendChild(el('path', { fill, d: `M${cx - w * .1} ${base - h * .92} L${cx} ${base - h * 1.12} L${cx + w * .1} ${base - h * .92}Z` }));
      const light = el('circle', { cx, cy: base - h * 1.12, r: 2.2, fill: '#ff6a4d' });
      light.appendChild(el('animate', { attributeName: 'opacity', values: '1;.2;1', dur: '2s', repeatCount: 'indefinite' }));
      g.appendChild(light);
    }
    if (lit) for (let yy = base - h * .58; yy < base - 8; yy += 14) for (let xx = x + 6; xx < x + w - 6; xx += 9)
      if (Math.random() < lit) g.appendChild(el('rect', { x: xx, y: yy, width: 3, height: 6, fill: Math.random() < .85 ? '#f2b35b' : '#6fc4c8', opacity: rnd(.35, .95) }));
    city.appendChild(g);
  }
  [['#14273c', 0, 330, 520, 1], ['#0e1d2f', .12, 240, 420, .5], ['#08111e', .18, 160, 300, .35]].forEach(([fill, lit, hmin, hmax, sp]) => {
    let x = -40; while (x < 1520) { const w = rnd(50, 110); tower(x, w, rnd(hmin, hmax), fill, lit, Math.random() < sp); x += w + rnd(4, 26); }
  });
  const traffic = document.querySelector('.traffic');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  for (let i = 0; i < 9; i++) {
    const e = document.createElement('i'), reverse = i % 3 === 0;
    if (reverse) e.className = 'r';
    traffic.appendChild(e);
    if (reducedMotion) continue;
    const top = rnd(20, 72), duration = rnd(7, 16) * 1000, delay = rnd(0, 16) * 1000, width = rnd(40, 90);
    e.animate([
      { top: `${top}%`, width: `${width}px`, transform: reverse ? 'translateX(110vw)' : 'translateX(-120px)' },
      { transform: reverse ? 'translateX(-120px)' : 'translateX(110vw)' },
    ], { duration, delay: -delay, iterations: Infinity, easing: 'linear' });
  }
}

// ---------------------------------------------------------------- no trackers, measured
function measure() {
  const cookies = document.cookie ? document.cookie.split(';').filter(Boolean).length : 0;
  const third = performance.getEntriesByType('resource').filter((e) => { try { return new URL(e.name).origin !== location.origin; } catch { return true; } }).length;
  let stored = 0;
  try { stored += localStorage.length + sessionStorage.length; } catch { /* storage blocked: nothing stored either */ }
  $('m-cookies').textContent = cookies; $('m-third').textContent = third; $('m-store').textContent = stored;
}

// ---------------------------------------------------------------- wiring
document.addEventListener('DOMContentLoaded', () => {
  drawCity();
  refreshDynamic = () => {
    renderSent();
    if (incoming && !$('v-gone').hidden) $('gone-msg').textContent = incoming.gone === 'nokey' ? t('gone.nokey') : goneMessage(incoming.meta || { state: 'gone' });
    if (incoming?.meta?.created) $('arr-when').textContent = t('arr.sealed', { t: relTime(incoming.meta.created) });
  };
  for (const b of document.querySelectorAll('[data-lang]')) b.addEventListener('click', () => setLang(b.dataset.lang));
  for (const b of document.querySelectorAll('#ttl button')) b.addEventListener('click', () => {
    ttl = Number(b.dataset.ttl);
    for (const o of document.querySelectorAll('#ttl button')) o.setAttribute('aria-pressed', o === b);
  });
  $('pp-on').addEventListener('change', (e) => { $('pp-field').hidden = !e.target.checked; if (e.target.checked) $('pp').focus(); });
  $('msg').addEventListener('input', updateCount);
  $('seal').addEventListener('click', onSeal);
  $('again').addEventListener('click', () => { sent = null; clearInterval(pollTimer); show('v-seal'); $('msg').focus(); });
  $('rcopy').addEventListener('click', async (e) => {
    await navigator.clipboard.writeText(sent.receiptUrl).catch(() => {});
    e.target.textContent = t('copied'); setTimeout(() => { e.target.textContent = t('copy'); }, 1500);
  });
  $('copy').addEventListener('click', async (e) => {
    await navigator.clipboard.writeText(sent.url).catch(() => {});
    e.target.textContent = t('copied'); setTimeout(() => { e.target.textContent = t('copy'); }, 1500);
  });
  $('open').addEventListener('click', onOpen);
  $('open-pp').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('open').click(); });
  $('copy-secret').addEventListener('click', async (e) => {
    await navigator.clipboard.writeText($('secret').textContent).catch(() => {});
    e.target.textContent = t('copied'); setTimeout(() => { e.target.textContent = t('op.copy'); }, 1500);
  });

  setLang(new URLSearchParams(location.search).get('lang') || (navigator.language || 'en').slice(0, 2));
  const m = location.pathname.match(/^\/c\/([A-Za-z0-9_-]{22})$/);
  const r = location.pathname.match(/^\/r\/([A-Za-z0-9_-]{22})$/), rk = location.hash.slice(1);
  if (m) arrive(m[1]);
  else if (r && /^[A-Za-z0-9_-]{43}$/.test(rk)) {
    sent = { id: r[1], trackKey: rk, receiptUrl: location.href, url: '', state: 'sealed' };
    show('v-sent'); renderSent(); poll(); pollTimer = setInterval(poll, 10000);
  } else show('v-seal');
  measure(); setInterval(measure, 5000);
});
