/* NANO BURGER - shared customer runtime (vanilla JavaScript, no framework). */
(function () {
  'use strict';

  // ---------------------------------------------------------------- state ---
  const state = {
    user: null,
    cart: { item_count: 0, subtotal: 0, items: [] },
    config: null,
    lang: localStorage.getItem('nb_lang') || 'uz'
  };

  // ------------------------------------------------------------------ i18n ---
  const DICT = {
    uz: {
      'nav.menu': 'Menyu',
      'nav.promos': 'Aksiyalar',
      'nav.about': 'Biz haqimizda',
      'nav.contact': 'Kontakt',
      'nav.order': 'Buyurtma berish',
      'nav.allMenu': 'Butun menyu',
      'hero.eyebrow': "Toshkentdagi premium burger oshxonasi",
      'hero.title': "Har bir luqma — alohida lazzat",
      'hero.text': "Yangi mahsulotlar, aniq retsept va 30 daqiqada issiq yetkazib berish. NANO BURGER — har kuni yangi ta'm.",
      'hero.cta': 'Menyuni ko‘rish',
      'hero.secondary': 'Aksiyalar',
      'categories.title': 'Kategoriyalar',
      'categories.eyebrow': 'Tanlang',
      'popular.title': 'Ommabop taomlar',
      'popular.eyebrow': 'Eng ko‘p buyurtma',
      'popular.all': 'Barchasi',
      'promos.title': 'Aksiyalar va to‘plamlar',
      'promos.eyebrow': 'Tejamkor tanlov',
      'promos.all': 'Barcha aksiyalar',
      'promo.combo.title': 'Kombo to‘plamlar',
      'promo.combo.text': 'Burger, fri va ichimlik — birgalikda 25% arzon.',
      'promo.pizza.title': 'Pitsa kechasi',
      'promo.pizza.text': 'Ikkinchi pitsa sovg‘a. Har kuni 18:00 dan keyin.',
      'promo.chicken.title': 'Tovuq bayrami',
      'promo.chicken.text': '8 dona xrustyashiy tovuq + 2 sous.',
      'offers.title': 'Maxsus takliflar',
      'offers.eyebrow': 'Faqat shu hafta',
      'gallery.title': 'Bizning oshxona',
      'gallery.eyebrow': 'Atmosfera',
      'about.title': 'NANO BURGER haqida',
      'about.eyebrow': 'Bizning hikoya',
      'about.text': "Biz 2019-yildan Toshkentda ishlaymiz. Har bir burger 150 gramm yangi mol go‘shtidan, har bir pitsa qo‘lda yoyilgan xamirdan tayyorlanadi. Oshxonamiz ochiq — tayyorlash jarayonini ko‘rishingiz mumkin.",
      'about.hours': 'Har kuni 10:00 — 23:00',
      'about.stat.orders': 'Buyurtma',
      'about.stat.rating': 'O‘rtacha baho',
      'about.stat.minutes': 'Daqiqada yetkazish',
      'benefits.title': 'Nega NANO BURGER?',
      'benefits.eyebrow': 'Xizmat afzalliklari',
      'benefit.fast.title': 'Tezkor yetkazish',
      'benefit.fast.text': 'O‘rtacha 30 daqiqada issiq va yangi taom.',
      'benefit.fresh.title': 'Yangi mahsulotlar',
      'benefit.fresh.text': 'Har kuni yetkazib beriladigan mahsulotlar.',
      'benefit.secure.title': 'Xavfsiz to‘lov',
      'benefit.secure.text': 'Naqd, Click, Payme va Uzum.',
      'benefit.support.title': 'Qo‘llab-quvvatlash',
      'benefit.support.text': 'Buyurtma bo‘yicha jonli aloqa.',
      'reviews.title': 'Mijozlar fikri',
      'reviews.eyebrow': 'Baho va sharhlar',
      'contact.title': 'Biz bilan bog‘laning',
      'contact.eyebrow': 'Kontakt',
      'contact.address': 'Manzil',
      'contact.phone': 'Telefon',
      'contact.hours': 'Ish vaqti',
      'contact.delivery': 'Yetkazib berish',
      'footer.about': 'NANO BURGER — Toshkentdagi premium burger oshxonasi. Yangi mahsulot, tez yetkazish va samimiy xizmat.',
      'footer.nav': 'Sahifalar',
      'footer.help': 'Yordam',
      'footer.contact': 'Aloqa',
      'footer.rights': 'Barcha huquqlar himoyalangan.',
      'menu.title': 'Menyu',
      'menu.subtitle': 'Barcha taomlar bir joyda. Kategoriyani tanlang yoki qidiring.',
      'menu.search': 'Taom qidirish...',
      'menu.empty': 'Hech narsa topilmadi',
      'menu.add': 'Savatga',
      'menu.from': 'dan',
      'cart.title': 'Savat',
      'cart.empty': 'Savat bo‘sh',
      'cart.emptyText': 'Menyu bo‘limidan mazali taom tanlang.',
      'cart.toMenu': 'Menyuga o‘tish',
      'cart.summary': 'Buyurtma xulosasi',
      'cart.subtotal': 'Taomlar',
      'cart.delivery': 'Yetkazib berish',
      'cart.discount': 'Chegirma',
      'cart.total': 'Jami',
      'cart.checkout': 'Buyurtmani tasdiqlash',
      'cart.details': 'Yetkazib berish manzili',
      'cart.name': 'Ism',
      'cart.phone': 'Telefon',
      'cart.address': 'Manzil',
      'cart.house': 'Uy',
      'cart.entrance': 'Kirish',
      'cart.floor': 'Qavat',
      'cart.apartment': 'Xonadon',
      'cart.note': 'Kuryer uchun izoh',
      'cart.payment': 'To‘lov usuli',
      'cart.cash': 'Naqd pul',
      'cart.promo': 'Promokod',
      'cart.apply': 'Qo‘llash',
      'cart.minOrder': 'Minimal buyurtma',
      'cart.loginFirst': 'Buyurtma berish uchun tizimga kiring',
      'cart.free': 'Bepul',
      'cart.removed': 'Savatdan olib tashlandi',
      'cart.added': 'Savatga qo‘shildi',
      'product.ingredients': 'Tarkibi',
      'product.options': 'Qo‘shimchalar',
      'product.quantity': 'Miqdori',
      'product.addToCart': 'Savatga qo‘shish',
      'product.unavailable': 'Hozircha mavjud emas',
      'profile.title': 'Profil',
      'profile.orders': 'Buyurtmalar',
      'profile.addresses': 'Manzillar',
      'profile.favorites': 'Sevimlilar',
      'profile.info': 'Ma’lumotlar',
      'profile.logout': 'Chiqish',
      'profile.loginTitle': 'Hisobingizga kiring',
      'profile.loginText': 'Telefon raqamingizni kiriting — SMS kod yuboramiz.',
      'profile.noOrders': 'Hali buyurtma yo‘q',
      'profile.noAddresses': 'Manzil qo‘shilmagan',
      'profile.addAddress': 'Manzil qo‘shish',
      'profile.save': 'Saqlash',
      'profile.name': 'Ism familiya',
      'profile.phone': 'Telefon',
      'profile.language': 'Til',
      'profile.noFavorites': 'Sevimlilar ro‘yxati bo‘sh',
      'tracking.title': 'Buyurtma kuzatuvi',
      'tracking.status': 'Holat',
      'tracking.courier': 'Kuryer',
      'tracking.chat': 'Chat',
      'tracking.call': 'Qo‘ng‘iroq',
      'tracking.arrived': 'Kuryer manzilingizga yetib keldi',
      'tracking.notFound': 'Buyurtma topilmadi',
      'tracking.eta': 'Yetib kelish',
      'tracking.lastUpdate': 'Oxirgi GPS',
      'tracking.rate': 'Buyurtmani baholang',
      'tracking.review': 'Sharh qoldiring',
      'tracking.submit': 'Yuborish',
      'tracking.delivered': 'Buyurtma yetkazildi',
      'auth.title': 'Tizimga kirish',
      'auth.subtitle': 'Telefon raqam orqali tez va xavfsiz.',
      'auth.phone': 'Telefon raqam',
      'auth.code': 'SMS kod',
      'auth.send': 'Kod yuborish',
      'auth.verify': 'Tasdiqlash',
      'auth.resend': 'Kodni qayta yuborish',
      'auth.codeSent': 'Kod yuborildi',
      'auth.welcome': 'Xush kelibsiz',
      'auth.logout': 'Tizimdan chiqdingiz',
      'common.loading': 'Yuklanmoqda...',
      'common.error': 'Xatolik yuz berdi',
      'common.save': 'Saqlash',
      'common.cancel': 'Bekor qilish',
      'common.close': 'Yopish',
      'common.min': 'daq',
      'common.rating': 'baho',
      'common.login': 'Kirish',
      'common.account': 'Hisob',
      'common.cart': 'Savat',
      'common.home': 'Bosh sahifa',
      'common.menu': 'Menyu',
      'common.profile': 'Profil',
      'common.all': 'Barchasi',
      'common.som': 'so‘m',
      'call.calling': 'Qo‘ng‘iroq qilinmoqda...',
      'call.incoming': 'Kiruvchi qo‘ng‘iroq',
      'call.accept': 'Qabul qilish',
      'call.reject': 'Rad etish',
      'call.end': 'Tugatish',
      'call.mute': 'Mikrofon',
      'call.failed': 'Audio aloqa o‘rnatilmadi. Chatdan foydalaning.',
      'call.secure': 'Qo‘ng‘iroq yozib olinmaydi',
      'chat.title': 'Kuryer bilan chat',
      'chat.placeholder': 'Xabar yozing...',
      'chat.send': 'Yuborish',
      'chat.closed': 'Suhbat yopilgan',
      'chat.empty': 'Hali xabar yo‘q'
    },
    ru: {
      'nav.menu': 'Меню',
      'nav.promos': 'Акции',
      'nav.about': 'О нас',
      'nav.contact': 'Контакты',
      'nav.order': 'Заказать',
      'nav.allMenu': 'Всё меню',
      'hero.eyebrow': 'Премиальная бургерная в Ташкенте',
      'hero.title': 'Каждый кусок — особенный вкус',
      'hero.text': 'Свежие продукты, точный рецепт и доставка за 30 минут. NANO BURGER — новый вкус каждый день.',
      'hero.cta': 'Смотреть меню',
      'hero.secondary': 'Акции',
      'categories.title': 'Категории',
      'categories.eyebrow': 'Выберите',
      'popular.title': 'Популярные блюда',
      'popular.eyebrow': 'Заказывают чаще всего',
      'popular.all': 'Все',
      'promos.title': 'Акции и наборы',
      'promos.eyebrow': 'Выгодный выбор',
      'promos.all': 'Все акции',
      'promo.combo.title': 'Комбо-наборы',
      'promo.combo.text': 'Бургер, фри и напиток — вместе на 25% дешевле.',
      'promo.pizza.title': 'Вечер пиццы',
      'promo.pizza.text': 'Вторая пицца в подарок. Каждый день после 18:00.',
      'promo.chicken.title': 'Праздник курицы',
      'promo.chicken.text': '8 кусочков хрустящей курицы + 2 соуса.',
      'offers.title': 'Специальные предложения',
      'offers.eyebrow': 'Только на этой неделе',
      'gallery.title': 'Наша кухня',
      'gallery.eyebrow': 'Атмосфера',
      'about.title': 'О NANO BURGER',
      'about.eyebrow': 'Наша история',
      'about.text': 'Мы работаем в Ташкенте с 2019 года. Каждый бургер готовится из 150 граммов свежей говядины, каждая пицца — из теста ручной раскатки. Наша кухня открыта — вы можете увидеть процесс.',
      'about.hours': 'Ежедневно 10:00 — 23:00',
      'about.stat.orders': 'Заказов',
      'about.stat.rating': 'Средняя оценка',
      'about.stat.minutes': 'Минут доставка',
      'benefits.title': 'Почему NANO BURGER?',
      'benefits.eyebrow': 'Преимущества',
      'benefit.fast.title': 'Быстрая доставка',
      'benefit.fast.text': 'В среднем 30 минут — горячим и свежим.',
      'benefit.fresh.title': 'Свежие продукты',
      'benefit.fresh.text': 'Поставки продуктов каждый день.',
      'benefit.secure.title': 'Безопасная оплата',
      'benefit.secure.text': 'Наличные, Click, Payme и Uzum.',
      'benefit.support.title': 'Поддержка',
      'benefit.support.text': 'Живая связь по вашему заказу.',
      'reviews.title': 'Отзывы клиентов',
      'reviews.eyebrow': 'Оценки и отзывы',
      'contact.title': 'Свяжитесь с нами',
      'contact.eyebrow': 'Контакты',
      'contact.address': 'Адрес',
      'contact.phone': 'Телефон',
      'contact.hours': 'Часы работы',
      'contact.delivery': 'Доставка',
      'footer.about': 'NANO BURGER — премиальная бургерная в Ташкенте. Свежие продукты, быстрая доставка и искренний сервис.',
      'footer.nav': 'Страницы',
      'footer.help': 'Помощь',
      'footer.contact': 'Контакты',
      'footer.rights': 'Все права защищены.',
      'menu.title': 'Меню',
      'menu.subtitle': 'Все блюда в одном месте. Выберите категорию или найдите блюдо.',
      'menu.search': 'Поиск блюда...',
      'menu.empty': 'Ничего не найдено',
      'menu.add': 'В корзину',
      'menu.from': 'от',
      'cart.title': 'Корзина',
      'cart.empty': 'Корзина пуста',
      'cart.emptyText': 'Выберите вкусное блюдо в меню.',
      'cart.toMenu': 'Перейти в меню',
      'cart.summary': 'Итого',
      'cart.subtotal': 'Блюда',
      'cart.delivery': 'Доставка',
      'cart.discount': 'Скидка',
      'cart.total': 'Всего',
      'cart.checkout': 'Оформить заказ',
      'cart.details': 'Адрес доставки',
      'cart.name': 'Имя',
      'cart.phone': 'Телефон',
      'cart.address': 'Адрес',
      'cart.house': 'Дом',
      'cart.entrance': 'Подъезд',
      'cart.floor': 'Этаж',
      'cart.apartment': 'Квартира',
      'cart.note': 'Комментарий курьеру',
      'cart.payment': 'Способ оплаты',
      'cart.cash': 'Наличные',
      'cart.promo': 'Промокод',
      'cart.apply': 'Применить',
      'cart.minOrder': 'Минимальный заказ',
      'cart.loginFirst': 'Войдите, чтобы оформить заказ',
      'cart.free': 'Бесплатно',
      'cart.removed': 'Удалено из корзины',
      'cart.added': 'Добавлено в корзину',
      'product.ingredients': 'Состав',
      'product.options': 'Дополнительно',
      'product.quantity': 'Количество',
      'product.addToCart': 'Добавить в корзину',
      'product.unavailable': 'Временно недоступно',
      'profile.title': 'Профиль',
      'profile.orders': 'Заказы',
      'profile.addresses': 'Адреса',
      'profile.favorites': 'Избранное',
      'profile.info': 'Данные',
      'profile.logout': 'Выйти',
      'profile.loginTitle': 'Войдите в аккаунт',
      'profile.loginText': 'Введите номер телефона — мы отправим SMS код.',
      'profile.noOrders': 'Заказов пока нет',
      'profile.noAddresses': 'Адреса не добавлены',
      'profile.addAddress': 'Добавить адрес',
      'profile.save': 'Сохранить',
      'profile.name': 'Имя и фамилия',
      'profile.phone': 'Телефон',
      'profile.language': 'Язык',
      'profile.noFavorites': 'Избранное пусто',
      'tracking.title': 'Отслеживание заказа',
      'tracking.status': 'Статус',
      'tracking.courier': 'Курьер',
      'tracking.chat': 'Чат',
      'tracking.call': 'Позвонить',
      'tracking.arrived': 'Курьер прибыл по вашему адресу',
      'tracking.notFound': 'Заказ не найден',
      'tracking.eta': 'Прибытие',
      'tracking.lastUpdate': 'Последний GPS',
      'tracking.rate': 'Оцените заказ',
      'tracking.review': 'Оставьте отзыв',
      'tracking.submit': 'Отправить',
      'tracking.delivered': 'Заказ доставлен',
      'auth.title': 'Вход в аккаунт',
      'auth.subtitle': 'Быстро и безопасно по номеру телефона.',
      'auth.phone': 'Номер телефона',
      'auth.code': 'SMS код',
      'auth.send': 'Отправить код',
      'auth.verify': 'Подтвердить',
      'auth.resend': 'Отправить код снова',
      'auth.codeSent': 'Код отправлен',
      'auth.welcome': 'Добро пожаловать',
      'auth.logout': 'Вы вышли из аккаунта',
      'common.loading': 'Загрузка...',
      'common.error': 'Произошла ошибка',
      'common.save': 'Сохранить',
      'common.cancel': 'Отмена',
      'common.close': 'Закрыть',
      'common.min': 'мин',
      'common.rating': 'рейтинг',
      'common.login': 'Войти',
      'common.account': 'Аккаунт',
      'common.cart': 'Корзина',
      'common.home': 'Главная',
      'common.menu': 'Меню',
      'common.profile': 'Профиль',
      'common.all': 'Все',
      'common.som': 'сум',
      'call.calling': 'Звоним...',
      'call.incoming': 'Входящий звонок',
      'call.accept': 'Принять',
      'call.reject': 'Отклонить',
      'call.end': 'Завершить',
      'call.mute': 'Микрофон',
      'call.failed': 'Аудиосвязь не установлена. Используйте чат.',
      'call.secure': 'Звонок не записывается',
      'chat.title': 'Чат с курьером',
      'chat.placeholder': 'Напишите сообщение...',
      'chat.send': 'Отправить',
      'chat.closed': 'Чат закрыт',
      'chat.empty': 'Сообщений пока нет'
    }
  };

  function t(key) {
    const table = DICT[state.lang] || DICT.uz;
    return table[key] || DICT.uz[key] || key;
  }

  // ----------------------------------------------------------------- icons ---
  const ICONS = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
    cart: '<path d="M6 7h12l-1.2 12.1a2 2 0 0 1-2 1.9H9.2a2 2 0 0 1-2-1.9L6 7Z"/><path d="M9.2 7a2.8 2.8 0 0 1 5.6 0"/>',
    heart: '<path d="M12 20.2S4.8 15.7 4.8 10.9A4.1 4.1 0 0 1 12 8.1a4.1 4.1 0 0 1 7.2 2.8c0 4.8-7.2 9.3-7.2 9.3Z"/>',
    user: '<circle cx="12" cy="8.2" r="3.6"/><path d="M5 20c.4-3.2 3.2-5.2 7-5.2s6.6 2 7 5.2"/>',
    phone: '<path d="M6.3 3.5h3l1.9 4.7-2.2 1.5a12 12 0 0 0 5.3 5.3l1.5-2.2 4.7 1.9v3a2 2 0 0 1-2.2 2A16.3 16.3 0 0 1 4.3 5.7a2 2 0 0 1 2-2.2Z"/>',
    pin: '<path d="M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11Z"/><circle cx="12" cy="10" r="2.5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.2V12l3.2 2"/>',
    star: '<path d="m12 3.5 2.6 5.2 5.7.8-4.1 4 .9 5.7-5.1-2.7-5.1 2.7.9-5.7-4.1-4 5.7-.8L12 3.5Z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    x: '<path d="m6 6 12 12M18 6 6 18"/>',
    check: '<path d="m5 13 4.5 4.5L19 7"/>',
    arrow: '<path d="M4 12h15M13 6l6 6-6 6"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    bike: '<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M9 17h6l-3-8H8m4 0 4 3"/>',
    chat: '<path d="M4.5 5.5h15v10.5H9l-4.5 4V5.5Z"/>',
    bell: '<path d="M6.5 16v-5a5.5 5.5 0 1 1 11 0v5l1.8 2H4.7l1.8-2Z"/><path d="M10 20h4"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    trash: '<path d="M5 7h14M9.5 7V5h5v2M7.2 7l.9 13h7.8l.9-13"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/>',
    home: '<path d="M4 11 12 4l8 7v9H4v-9Z"/>',
    bag: '<path d="M6 7h12v13H6z"/><path d="M9 7V5.5a3 3 0 0 1 6 0V7"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-6M22 20H2"/>',
    users: '<circle cx="9" cy="9" r="3"/><path d="M3 19c0-2.8 2.7-4.5 6-4.5s6 1.7 6 4.5"/><path d="M16 6.2a3 3 0 0 1 0 5.6M17.5 19c0-2-.7-3.5-2-4.5"/>',
    shield: '<path d="M12 3.5 19 6v6c0 4-3 7-7 8.5C8 19 5 16 5 12V6l7-2.5Z"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8"/>',
    chef: '<path d="M7 16h10v4H7z"/><path d="M7 16a4 4 0 0 1-1-7.8A3.5 3.5 0 0 1 12 5a3.5 3.5 0 0 1 6 3.2A4 4 0 0 1 17 16"/>',
    box: '<path d="M4 8 12 4l8 4v9l-8 4-8-4V8Z"/><path d="M4 8l8 4 8-4M12 12v9"/>',
    list: '<path d="M8 7h12M8 12h12M8 17h12"/><circle cx="4.5" cy="7" r="0.8"/><circle cx="4.5" cy="12" r="0.8"/><circle cx="4.5" cy="17" r="0.8"/>',
    location: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    burger: '<path d="M5 9.2A7 7 0 0 1 19 9.2H5Z"/><path d="M5 12.4h14"/><path d="M5 15.4h14a3.2 3.2 0 0 1-3.2 3.2H8.2A3.2 3.2 0 0 1 5 15.4Z"/>',
    pizza: '<path d="M12 4 20.5 19H3.5L12 4Z"/><circle cx="12" cy="12" r="1"/><circle cx="10" cy="16" r="1"/><circle cx="14.5" cy="16" r="1"/>',
    lavash: '<rect x="7.5" y="3.5" width="9" height="17" rx="4.5" transform="rotate(-18 12 12)"/><path d="M9 8.5h6M9 12h6"/>',
    chicken: '<path d="M13.5 4.2a4.8 4.8 0 0 1 4 8.2l-2 2-5.9-5.9 2-2a4.8 4.8 0 0 1 1.9-2.3Z"/><path d="m10 9-5.5 5.5L3.5 20l5.5-1L14.5 13"/>',
    appetizer: '<path d="M4 11.5h16a8 8 0 0 1-16 0Z"/><path d="M3 20h18"/>',
    fries: '<path d="M6.5 8.5h11L16 20H8L6.5 8.5Z"/><path d="M9.5 8.5V4M12 8.5V3.2M14.5 8.5V5"/>',
    drink: '<path d="M7 8h10l-1.2 12.2H8.2L7 8Z"/><path d="M9.5 8V4.5M13 8V5.5"/>',
    dessert: '<path d="M6 20h12l-1.2-6H7.2L6 20Z"/><path d="M6.2 14a5.8 5.8 0 0 1 11.6 0"/>',
    combo: '<path d="M4 9h16v11H4z"/><path d="M4 9 8 4h8l4 5"/><path d="M12 9v11"/>',
    scooter: '<circle cx="5.5" cy="17.5" r="2.8"/><circle cx="18" cy="17.5" r="2.8"/><path d="M8.3 17.5h6.4l-2.4-7H9.6"/><path d="M14.5 6.5h2.2l1.6 8"/>',
    wallet: '<path d="M4 7h14a2 2 0 0 1 2 2v9H4V7Z"/><path d="M4 7l2-3h11l1 3"/><circle cx="16.5" cy="13" r="1.2"/>',
    gift: '<path d="M4 10h16v10H4z"/><path d="M4 10 6 5h12l2 5M12 10v10"/><path d="M12 10S9.5 5 8 6.5 10 10 12 10Zm0 0s2.5-5 4-3.5S14 10 12 10Z"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 12a6.5 6.5 0 0 0 13 0M12 18.5V21"/>',
    "phone-off": '<path d="M3 3l18 18"/><path d="M6.3 3.5h3l1.9 4.7-2.2 1.5a12 12 0 0 0 5.3 5.3l1.5-2.2 4.7 1.9v3a2 2 0 0 1-2.2 2A16.3 16.3 0 0 1 4.3 5.7a2 2 0 0 1 2-2.2Z"/>',
    "volume": '<path d="M5 9h3l4-3v12l-4-3H5V9Z"/><path d="M16 9.5a4 4 0 0 1 0 5M18.5 7a7.5 7.5 0 0 1 0 10"/>',
    "grid": '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
    "tag": '<path d="M3 12.5V4h8.5L21 13.5 12.5 22 3 12.5Z"/><circle cx="7.5" cy="8" r="1.4"/>'
  };

  function icon(name, size) {
    const body = ICONS[name] || ICONS.box;
    const dimension = size || 20;
    return `<svg class="icon" width="${dimension}" height="${dimension}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  // ----------------------------------------------------------------- utils ---
  function money(value) {
    return `${new Intl.NumberFormat('ru-RU').format(Number(value) || 0).replace(/\u00A0/g, ' ')} UZS`;
  }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function stars(rating, size) {
    const rounded = Math.round(Number(rating) || 0);
    return `<span class="stars" aria-label="${Number(rating) || 0} / 5">${icon('star', size || 14)}<span>${(Number(rating) || 0).toFixed(1)}</span></span>`;
  }

  class ApiError extends Error {
    constructor(status, code, message, details) {
      super(message || code || 'API error');
      this.status = status;
      this.code = code;
      this.details = details;
    }
  }

  async function api(path, options) {
    const opts = options || {};
    const response = await fetch(`/api${path}`, {
      method: opts.method || 'GET',
      credentials: 'include',
      headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    });
    let data = null;
    const text = await response.text();
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
    if (!response.ok) {
      throw new ApiError(response.status, data && data.error, (data && (data.message || data.error)) || `HTTP ${response.status}`, data && data.details);
    }
    return data;
  }

  // ----------------------------------------------------------------- toast ---
  function toast(message, type) {
    let host = document.getElementById('toast-host');
    if (!host) {
      host = document.createElement('div');
      host.id = 'toast-host';
      host.className = 'toast-host';
      document.body.appendChild(host);
    }
    const node = document.createElement('div');
    node.className = `toast ${type || ''}`;
    node.innerHTML = `${icon(type === 'error' ? 'x' : 'check', 16)}<span>${escapeHtml(message)}</span>`;
    host.appendChild(node);
    setTimeout(() => node.classList.add('visible'), 10);
    setTimeout(() => {
      node.classList.remove('visible');
      setTimeout(() => node.remove(), 300);
    }, 3200);
  }

  // ----------------------------------------------------------------- modal ---
  let modalHost = null;
  function openModal(innerHtml, options) {
    const opts = options || {};
    closeModal();
    modalHost = document.createElement('div');
    modalHost.className = 'modal-backdrop';
    modalHost.innerHTML = `
      <div class="modal ${opts.size || ''}" role="dialog" aria-modal="true">
        <button class="modal-close" aria-label="${t('common.close')}">${icon('x', 18)}</button>
        <div class="modal-body">${innerHtml}</div>
      </div>`;
    document.body.appendChild(modalHost);
    document.body.classList.add('no-scroll');
    modalHost.addEventListener('click', (event) => {
      if (event.target === modalHost) closeModal();
    });
    modalHost.querySelector('.modal-close').addEventListener('click', closeModal);
    document.addEventListener('keydown', escClose);
    return modalHost;
  }

  function escClose(event) {
    if (event.key === 'Escape') closeModal();
  }

  function closeModal() {
    if (modalHost) {
      modalHost.remove();
      modalHost = null;
      document.body.classList.remove('no-scroll');
      document.removeEventListener('keydown', escClose);
    }
  }

  // ------------------------------------------------------------------ auth ---
  async function loadUser() {
    try {
      const data = await api('/auth/me');
      state.user = data.user;
    } catch (_) {
      state.user = null;
    }
    document.dispatchEvent(new CustomEvent('nb:auth', { detail: { user: state.user } }));
    return state.user;
  }

  async function loadConfig() {
    try {
      state.config = await api('/catalog/config');
    } catch (_) {
      state.config = null;
    }
    return state.config;
  }

  function openAuthModal(options) {
    const opts = options || {};
    const host = openModal(`
      <div class="auth-modal">
        <p class="eyebrow">${t('nav.order')}</p>
        <h3>${t('auth.title')}</h3>
        <p class="muted">${t('auth.subtitle')}</p>
        <form class="auth-step" data-step="1">
          <label class="field"><span>${t('auth.phone')}</span>
            <input name="phone" type="tel" inputmode="tel" placeholder="+998 90 123 45 67" required>
          </label>
          <button class="btn btn-dark btn-block" type="submit">${t('auth.send')}</button>
        </form>
        <form class="auth-step" data-step="2" hidden>
          <label class="field"><span>${t('auth.code')}</span>
            <input name="code" type="text" inputmode="numeric" maxlength="6" placeholder="000000" autocomplete="one-time-code" required>
          </label>
          <p class="dev-hint" hidden></p>
          <button class="btn btn-dark btn-block" type="submit">${t('auth.verify')}</button>
          <button class="link-btn" type="button" data-resend>${t('auth.resend')}</button>
        </form>
      </div>`);

    const stepOne = host.querySelector('form[data-step="1"]');
    const stepTwo = host.querySelector('form[data-step="2"]');
    const hint = host.querySelector('.dev-hint');
    let phone = '';

    async function requestCode() {
      const data = await api('/auth/otp/request', { method: 'POST', body: { phone } });
      stepOne.hidden = true;
      stepTwo.hidden = false;
      stepTwo.querySelector('input[name="code"]').focus();
      if (data.dev_code) {
        hint.hidden = false;
        hint.textContent = `Development rejimi: kod ${data.dev_code}`;
      }
    }

    stepOne.addEventListener('submit', async (event) => {
      event.preventDefault();
      phone = stepOne.querySelector('input[name="phone"]').value.trim();
      try {
        await requestCode();
        toast(t('auth.codeSent'));
      } catch (error) {
        toast(error.message || t('common.error'), 'error');
      }
    });

    stepTwo.addEventListener('submit', async (event) => {
      event.preventDefault();
      const code = stepTwo.querySelector('input[name="code"]').value.trim();
      try {
        const data = await api('/auth/otp/verify', { method: 'POST', body: { phone, code } });
        state.user = data.user;
        closeModal();
        toast(`${t('auth.welcome')}, ${data.user.full_name || data.user.phone}`);
        await refreshCart();
        document.dispatchEvent(new CustomEvent('nb:auth', { detail: { user: state.user } }));
        if (typeof opts.onSuccess === 'function') opts.onSuccess(state.user);
      } catch (error) {
        toast(error.message || t('common.error'), 'error');
      }
    });

    stepTwo.querySelector('[data-resend]').addEventListener('click', async () => {
      try {
        await requestCode();
        toast(t('auth.codeSent'));
      } catch (error) {
        toast(error.message || t('common.error'), 'error');
      }
    });
  }

  function requireLogin(callback, message) {
    if (state.user) {
      if (typeof callback === 'function') callback(state.user);
      return;
    }
    if (message) toast(message);
    openAuthModal({ onSuccess: callback });
  }

  // ------------------------------------------------------------------ cart ---
  async function refreshCart() {
    try {
      const cart = await api('/cart');
      state.cart = cart;
      document.querySelectorAll('[data-cart-count]').forEach((node) => {
        node.textContent = cart.item_count;
        node.classList.toggle('is-empty', cart.item_count === 0);
      });
    } catch (_) {
      /* offline or cookie blocked */
    }
    return state.cart;
  }

  async function addToCart(productId, quantity, optionIds, label) {
    try {
      await api('/cart/items', {
        method: 'POST',
        body: { product_id: productId, quantity: quantity || 1, options: optionIds || [] }
      });
      await refreshCart();
      toast(label || t('cart.added'));
      return true;
    } catch (error) {
      toast(error.message || t('common.error'), 'error');
      return false;
    }
  }

  // --------------------------------------------------------------- products ---
  function productCard(product) {
    const name = state.lang === 'ru' ? product.name_ru : product.name_uz;
    const description = state.lang === 'ru' ? product.description_ru : product.description_uz;
    const badge = product.discount_percent > 0
      ? `<span class="badge badge-sale">-${product.discount_percent}%</span>`
      : (product.is_new ? `<span class="badge">NEW</span>` : '');
    return `
      <article class="product-card" data-product-id="${product.id}">
        <button class="fav-btn ${product.is_favorite ? 'active' : ''}" data-favorite="${product.id}" aria-label="Sevimli">${icon('heart', 18)}</button>
        ${badge}
        <a class="product-media" href="/menu.html?product=${product.id}">
          <img src="${escapeHtml(product.image_url || '/assets/images/burger.jpg')}" alt="${escapeHtml(name)}" loading="lazy">
        </a>
        <div class="product-body">
          <div class="product-meta">${stars(product.rating)}<span class="dot"></span><span>${product.prep_minutes} ${t('common.min')}</span></div>
          <h3><a href="/menu.html?product=${product.id}">${escapeHtml(name)}</a></h3>
          <p class="product-desc">${escapeHtml((description || '').slice(0, 92))}</p>
          <div class="product-foot">
            <div class="price">
              <strong>${money(product.price)}</strong>
              ${product.old_price ? `<s>${money(product.old_price)}</s>` : ''}
            </div>
            <button class="add-btn" data-add="${product.id}" aria-label="${t('menu.add')}">${icon('plus', 18)}</button>
          </div>
        </div>
      </article>`;
  }

  async function toggleFavorite(productId, button) {
    requireLogin(async () => {
      const active = button.classList.contains('active');
      try {
        await api(`/catalog/favorites/${productId}`, { method: active ? 'DELETE' : 'POST' });
        button.classList.toggle('active', !active);
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }

  // --------------------------------------------------------------- product modal ---
  async function openProduct(productId) {
    try {
      const data = await api(`/catalog/products/${productId}`);
      const product = data.product;
      const name = state.lang === 'ru' ? product.name_ru : product.name_uz;
      const description = state.lang === 'ru' ? product.description_ru : product.description_uz;
      const ingredients = state.lang === 'ru' ? product.ingredients_ru : product.ingredients_uz;

      const optionsHtml = (product.options || []).map((option) => `
        <label class="option-row">
          <input type="checkbox" value="${option.id}" data-price="${option.price}">
          <span>${escapeHtml(state.lang === 'ru' ? option.name_ru : option.name_uz)}</span>
          <em>${option.price ? `+ ${money(option.price)}` : t('cart.free')}</em>
        </label>`).join('');

      const host = openModal(`
        <div class="product-modal">
          <div class="product-modal-media">
            <img src="${escapeHtml(product.image_url)}" alt="${escapeHtml(name)}">
          </div>
          <div class="product-modal-info">
            <p class="eyebrow">${escapeHtml(product.category_slug || '')}</p>
            <h3>${escapeHtml(name)}</h3>
            <div class="product-meta">${stars(product.rating)}<span class="dot"></span><span>${product.review_count} ${t('common.rating')}</span></div>
            <p class="muted">${escapeHtml(description || '')}</p>
            ${ingredients ? `<div class="ingredients"><span>${t('product.ingredients')}</span><p>${escapeHtml(ingredients)}</p></div>` : ''}
            ${optionsHtml ? `<div class="option-group"><span class="option-title">${t('product.options')}</span>${optionsHtml}</div>` : ''}
            <div class="product-modal-foot">
              <div class="qty-control">
                <button type="button" data-qty="-1" aria-label="minus">${icon('minus', 16)}</button>
                <input type="number" value="1" min="1" max="99" data-qty-input inputmode="numeric">
                <button type="button" data-qty="1" aria-label="plus">${icon('plus', 16)}</button>
              </div>
              <button class="btn btn-dark" data-add-modal>${icon('cart', 18)}<span>${t('product.addToCart')}</span></button>
            </div>
            <div class="product-modal-price"><strong data-modal-total>${money(product.price)}</strong></div>
          </div>
        </div>`, { size: 'wide' });

      const qtyInput = host.querySelector('[data-qty-input]');
      const totalNode = host.querySelector('[data-modal-total]');
      const checkboxes = [...host.querySelectorAll('input[type="checkbox"]')];

      function recalc() {
        const qty = Math.max(1, Math.min(99, Number(qtyInput.value) || 1));
        const extras = checkboxes.filter((box) => box.checked)
          .reduce((sum, box) => sum + Number(box.dataset.price), 0);
        totalNode.textContent = money((product.price + extras) * qty);
      }

      host.querySelectorAll('[data-qty]').forEach((button) => {
        button.addEventListener('click', () => {
          qtyInput.value = String(Math.max(1, Math.min(99, Number(qtyInput.value) + Number(button.dataset.qty))));
          recalc();
        });
      });
      qtyInput.addEventListener('input', recalc);
      checkboxes.forEach((box) => box.addEventListener('change', recalc));
      host.querySelector('[data-add-modal]').addEventListener('click', async () => {
        const selected = checkboxes.filter((box) => box.checked).map((box) => Number(box.value));
        const ok = await addToCart(product.id, Number(qtyInput.value), selected, `${name} ${t('cart.added').toLowerCase()}`);
        if (ok) closeModal();
      });
      recalc();
    } catch (error) {
      toast(error.message || t('common.error'), 'error');
    }
  }

  // ----------------------------------------------------------------- header ---
  function headerMarkup(active) {
    const link = (href, key, id) => `<a href="${href}" class="${active === id ? 'active' : ''}" data-i18n="${key}">${t(key)}</a>`;
    return `
      <div class="header-inner">
        <a class="logo" href="/index.html" aria-label="NANO BURGER">
          <span>NANO BURGER</span><small>TASHKENT</small>
        </a>
        <nav class="main-nav">
          ${link('/menu.html', 'nav.menu', 'menu')}
          ${link('/index.html#promos', 'nav.promos', 'promos')}
          ${link('/index.html#about', 'nav.about', 'about')}
          ${link('/index.html#contact', 'nav.contact', 'contact')}
        </nav>
        <div class="header-actions">
          <a class="icon-btn" href="/menu.html" aria-label="Qidirish" title="Qidirish">${icon('search', 19)}</a>
          <a class="icon-btn hide-sm" href="/profile.html?tab=favorites" aria-label="Sevimlilar">${icon('heart', 19)}</a>
          <a class="cart-pill" href="/cart.html">
            ${icon('cart', 18)}<span data-cart-count>0</span>
          </a>
          <a class="account-link" href="/profile.html" id="account-link">
            ${icon('user', 18)}<span data-account-label>${t('common.login')}</span>
          </a>
          <button class="lang-switch" type="button" data-lang-switch>${state.lang === 'uz' ? 'RU' : 'UZ'}</button>
          <button class="icon-btn menu-toggle" type="button" data-menu-toggle aria-label="Menu">${icon('menu', 20)}</button>
        </div>
      </div>
      <div class="mobile-nav" data-mobile-nav hidden>
        <a href="/menu.html" data-i18n="nav.menu">${t('nav.menu')}</a>
        <a href="/index.html#promos" data-i18n="nav.promos">${t('nav.promos')}</a>
        <a href="/index.html#about" data-i18n="nav.about">${t('nav.about')}</a>
        <a href="/index.html#contact" data-i18n="nav.contact">${t('nav.contact')}</a>
      </div>`;
  }

  function footerMarkup(restaurant) {
    const info = restaurant || {};
    return `
      <div class="footer-inner">
        <div class="footer-brand">
          <span class="logo logo-light">NANO BURGER<small>TASHKENT</small></span>
          <p data-i18n="footer.about">${t('footer.about')}</p>
          <div class="footer-pay">
            <span>Click</span><span>Payme</span><span>Uzum</span><span>Naqd</span>
          </div>
        </div>
        <div class="footer-col">
          <h4 data-i18n="footer.nav">${t('footer.nav')}</h4>
          <a href="/menu.html" data-i18n="nav.menu">${t('nav.menu')}</a>
          <a href="/index.html#promos" data-i18n="nav.promos">${t('nav.promos')}</a>
          <a href="/index.html#about" data-i18n="nav.about">${t('nav.about')}</a>
          <a href="/tracking.html">Tracking</a>
        </div>
        <div class="footer-col">
          <h4 data-i18n="footer.help">${t('footer.help')}</h4>
          <a href="/profile.html?tab=orders" data-i18n="profile.orders">${t('profile.orders')}</a>
          <a href="/profile.html?tab=addresses" data-i18n="profile.addresses">${t('profile.addresses')}</a>
          <a href="/cart.html" data-i18n="cart.title">${t('cart.title')}</a>
          <a href="/staff-login.html">Staff</a>
        </div>
        <div class="footer-col">
          <h4 data-i18n="footer.contact">${t('footer.contact')}</h4>
          <p>${escapeHtml(info.address || "Toshkent, Amir Temur ko'chasi 1")}</p>
          <p>${escapeHtml(info.phone || '+998 90 000 00 00')}</p>
          <p>${escapeHtml((info.working_hours && `${info.working_hours.open} — ${info.working_hours.close}`) || '10:00 — 23:00')}</p>
          <p>${t('contact.delivery')}: ${money(info.delivery_fee || 12000)}</p>
        </div>
      </div>
      <div class="footer-bottom">
        <span>© ${new Date().getFullYear()} NANO BURGER. <span data-i18n="footer.rights">${t('footer.rights')}</span></span>
        <span>Uzbekistan · UZS</span>
      </div>`;
  }

  function mountHeader(options) {
    const opts = options || {};
    const host = document.getElementById('site-header');
    if (!host) return;
    host.className = 'site-header';
    host.innerHTML = headerMarkup(opts.active);
    const toggle = host.querySelector('[data-menu-toggle]');
    const mobileNav = host.querySelector('[data-mobile-nav]');
    if (toggle) {
      toggle.addEventListener('click', () => {
        mobileNav.hidden = !mobileNav.hidden;
      });
    }
    const langButton = host.querySelector('[data-lang-switch]');
    if (langButton) {
      langButton.addEventListener('click', () => {
        setLanguage(state.lang === 'uz' ? 'ru' : 'uz');
      });
    }
    updateAccountLabel();
    refreshCart();
  }

  function mountFooter(restaurant) {
    const host = document.getElementById('site-footer');
    if (!host) return;
    host.className = 'site-footer';
    host.innerHTML = footerMarkup(restaurant);
  }

  function updateAccountLabel() {
    const label = document.querySelector('[data-account-label]');
    if (!label) return;
    if (state.user) {
      const name = (state.user.full_name || state.user.phone || '').split(' ')[0];
      label.textContent = name || t('common.account');
    } else {
      label.textContent = t('common.login');
    }
  }

  function mountMobileTabs(active) {
    let nav = document.getElementById('mobile-tabbar');
    if (!nav) {
      nav = document.createElement('nav');
      nav.id = 'mobile-tabbar';
      nav.className = 'mobile-tabbar';
      document.body.appendChild(nav);
    }
    const items = [
      { href: '/index.html', icon: 'home', key: 'common.home', id: 'home' },
      { href: '/menu.html', icon: 'grid', key: 'common.menu', id: 'menu' },
      { href: '/cart.html', icon: 'cart', key: 'common.cart', id: 'cart' },
      { href: '/profile.html', icon: 'user', key: 'common.profile', id: 'profile' }
    ];
    nav.innerHTML = items.map((item) => `
      <a href="${item.href}" class="${active === item.id ? 'active' : ''}">
        ${icon(item.icon, 20)}<span>${t(item.key)}</span>
      </a>`).join('');
  }

  function setLanguage(lang) {
    state.lang = lang === 'ru' ? 'ru' : 'uz';
    localStorage.setItem('nb_lang', state.lang);
    document.documentElement.lang = state.lang;
    applyI18n();
    document.querySelectorAll('[data-lang-switch]').forEach((button) => {
      button.textContent = state.lang === 'uz' ? 'RU' : 'UZ';
    });
    document.dispatchEvent(new CustomEvent('nb:lang'));
  }

  function applyI18n(root) {
    const scope = root || document;
    scope.querySelectorAll('[data-i18n]').forEach((node) => {
      const key = node.getAttribute('data-i18n');
      const value = (DICT[state.lang] || {})[key] || (DICT.uz || {})[key];
      if (!value) return;
      if (node.dataset.i18nOriginal === undefined) node.dataset.i18nOriginal = node.textContent;
      node.textContent = value;
    });
    scope.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
      const key = node.getAttribute('data-i18n-placeholder');
      const value = (DICT[state.lang] || {})[key] || (DICT.uz || {})[key];
      if (value) node.setAttribute('placeholder', value);
    });
  }

  // --------------------------------------------------------------- delegate ---
  document.addEventListener('click', (event) => {
    const favButton = event.target.closest('[data-favorite]');
    if (favButton) {
      event.preventDefault();
      toggleFavorite(favButton.dataset.favorite, favButton);
      return;
    }
    const addButton = event.target.closest('[data-add]');
    if (addButton) {
      event.preventDefault();
      event.stopPropagation();
      const card = addButton.closest('[data-product-id]');
      if (card) openProduct(card.dataset.productId);
      return;
    }
    const productLink = event.target.closest('.product-media, .product-card h3 a');
    if (productLink && !event.ctrlKey && !event.metaKey) {
      const card = productLink.closest('[data-product-id]');
      if (card && productLink.getAttribute('href').includes('?product=')) {
        event.preventDefault();
        openProduct(card.dataset.productId);
      }
    }
  });

  document.addEventListener('nb:auth', () => {
    updateAccountLabel();
  });

  // ------------------------------------------------------------------ init ---
  async function init() {
    document.documentElement.lang = state.lang;
    await Promise.all([loadUser(), loadConfig()]);
    applyI18n();
    document.dispatchEvent(new CustomEvent('nb:lang'));
    if (window.NB_HEADER !== false) mountHeader({ active: window.NB_ACTIVE || '' });
    if (window.NB_MOBILE_TABS !== false) mountMobileTabs(window.NB_ACTIVE || '');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.NB = {
    state,
    t,
    icon,
    money,
    stars,
    escapeHtml,
    api,
    toast,
    openModal,
    closeModal,
    openAuthModal,
    requireLogin,
    loadUser,
    loadConfig,
    refreshCart,
    addToCart,
    productCard,
    openProduct,
    mountHeader,
    mountFooter,
    mountMobileTabs,
    applyI18n,
    setLanguage
  };
})();
