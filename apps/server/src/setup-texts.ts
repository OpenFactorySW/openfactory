/** Textos de la página /setup, en los mismos idiomas que la administración (apps/admin/src/i18n.ts). */
export interface SetupTexts {
  title: string; intro: string; firstName: string; lastName: string; email: string; password: string; confirm: string; submit: string;
  created: string; signIn: string;
  /** Traducción de los errores de createFirstAdmin, que la API devuelve siempre en inglés. */
  errors: Record<string, string>;
}

export const SETUP_ERRORS = {
  exists: 'The system is already set up. An administrator already exists.',
  email: 'A valid email is required.',
  short: 'The password must be at least 6 characters.',
  mismatch: 'The password confirmation does not match.',
} as const;

const errors = (exists: string, email: string, short: string, mismatch: string): Record<string, string> => ({
  [SETUP_ERRORS.exists]: exists, [SETUP_ERRORS.email]: email, [SETUP_ERRORS.short]: short, [SETUP_ERRORS.mismatch]: mismatch,
});

const TEXTS: Record<string, SetupTexts> = {
  en: {
    title: 'Initial setup', intro: 'Create the first administrator account.', firstName: 'First name', lastName: 'Last name', email: 'Email',
    password: 'Password', confirm: 'Confirm password', submit: 'Create administrator', created: 'Administrator created.', signIn: 'Sign in', errors: {},
  },
  es: {
    title: 'Configuración inicial', intro: 'Crea la cuenta del primer administrador.', firstName: 'Nombre', lastName: 'Apellido', email: 'Email',
    password: 'Contraseña', confirm: 'Confirmar contraseña', submit: 'Crear administrador', created: 'Administrador creado.', signIn: 'Iniciar sesión',
    errors: errors('El sistema ya está configurado. Ya existe un administrador.', 'Escribe un email válido.', 'La contraseña debe tener al menos 6 caracteres.', 'Las contraseñas no coinciden.'),
  },
  'pt-BR': {
    title: 'Configuração inicial', intro: 'Crie a conta do primeiro administrador.', firstName: 'Nome', lastName: 'Sobrenome', email: 'E-mail',
    password: 'Senha', confirm: 'Confirmar senha', submit: 'Criar administrador', created: 'Administrador criado.', signIn: 'Entrar',
    errors: errors('O sistema já está configurado. Já existe um administrador.', 'Informe um e-mail válido.', 'A senha deve ter pelo menos 6 caracteres.', 'As senhas não coincidem.'),
  },
  fr: {
    title: 'Configuration initiale', intro: 'Créez le compte du premier administrateur.', firstName: 'Prénom', lastName: 'Nom', email: 'E-mail',
    password: 'Mot de passe', confirm: 'Confirmer le mot de passe', submit: "Créer l'administrateur", created: 'Administrateur créé.', signIn: 'Se connecter',
    errors: errors('Le système est déjà configuré. Un administrateur existe déjà.', 'Saisissez une adresse e-mail valide.', 'Le mot de passe doit contenir au moins 6 caractères.', 'Les mots de passe ne correspondent pas.'),
  },
  de: {
    title: 'Ersteinrichtung', intro: 'Erstellen Sie das Konto des ersten Administrators.', firstName: 'Vorname', lastName: 'Nachname', email: 'E-Mail',
    password: 'Passwort', confirm: 'Passwort bestätigen', submit: 'Administrator erstellen', created: 'Administrator erstellt.', signIn: 'Anmelden',
    errors: errors('Das System ist bereits eingerichtet. Es gibt schon einen Administrator.', 'Geben Sie eine gültige E-Mail-Adresse ein.', 'Das Passwort muss mindestens 6 Zeichen lang sein.', 'Die Passwörter stimmen nicht überein.'),
  },
  'zh-CN': {
    title: '初始设置', intro: '创建第一个管理员账户。', firstName: '名字', lastName: '姓氏', email: '邮箱',
    password: '密码', confirm: '确认密码', submit: '创建管理员', created: '管理员已创建。', signIn: '登录',
    errors: errors('系统已完成设置，管理员已存在。', '请输入有效的邮箱地址。', '密码至少需要 6 个字符。', '两次输入的密码不一致。'),
  },
  ja: {
    title: '初期設定', intro: '最初の管理者アカウントを作成します。', firstName: '名', lastName: '姓', email: 'メールアドレス',
    password: 'パスワード', confirm: 'パスワードの確認', submit: '管理者を作成', created: '管理者を作成しました。', signIn: 'ログイン',
    errors: errors('システムは設定済みです。管理者がすでに存在します。', '有効なメールアドレスを入力してください。', 'パスワードは 6 文字以上で入力してください。', 'パスワードが一致しません。'),
  },
};

/** Textos del idioma pedido, o en inglés si no está disponible, junto con el código de idioma que se usó. */
export function setupTexts(locale: string): { lang: string; t: SetupTexts } {
  const lang = Object.hasOwn(TEXTS, locale) ? locale : 'en';
  return { lang, t: TEXTS[lang] };
}
