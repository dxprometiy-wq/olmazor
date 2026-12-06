'use strict';

/**
 * Idempotent seed. Safe to run on every boot:
 *  - categories / products / options are inserted once (ON CONFLICT DO NOTHING)
 *  - restaurant settings are filled with defaults only when missing
 *  - the first super admin is created from ADMIN_EMAIL / ADMIN_PASSWORD
 */

const db = require('./db');
const config = require('./config');
const security = require('./security');
const settingsService = require('./services/settings');

const CATEGORIES = [
  { slug: 'burger', uz: 'Burgerlar', ru: 'Бургеры', icon: 'burger', order: 1 },
  { slug: 'pizza', uz: 'Pitsa', ru: 'Пицца', icon: 'pizza', order: 2 },
  { slug: 'lavash', uz: 'Lavash', ru: 'Лаваш', icon: 'lavash', order: 3 },
  { slug: 'chicken', uz: 'Tovuq', ru: 'Курица', icon: 'chicken', order: 4 },
  { slug: 'appetizers', uz: 'Gazaklar', ru: 'Закуски', icon: 'appetizer', order: 5 },
  { slug: 'fries', uz: 'Fri kartoshka', ru: 'Картофель фри', icon: 'fries', order: 6 },
  { slug: 'drinks', uz: 'Ichimliklar', ru: 'Напитки', icon: 'drink', order: 7 },
  { slug: 'desserts', uz: 'Shirinliklar', ru: 'Десерты', icon: 'dessert', order: 8 },
  { slug: 'combos', uz: 'Kombo to‘plamlar', ru: 'Комбо-наборы', icon: 'combo', order: 9 }
];

const PRODUCTS = [
  // --- burgers -------------------------------------------------------------
  {
    cat: 'burger', slug: 'nano-classic-burger', uz: 'Nano Classic Burger', ru: 'Нано Классик Бургер',
    price: 32000, old: 38000, img: '/assets/images/burger.jpg', popular: true,
    descUz: 'Yumshoq brioche bulochka, 150 g mol go‘shti, chedar pishloq va uy sousi.',
    descRu: 'Мягкая булочка бриошь, 150 г говядины, чеддер и домашний соус.',
    ingUz: 'Brioche bulochka, mol go‘shti, cheddar, pomidor, salat, uy sousi',
    ingRu: 'Булочка бриошь, говядина, чеддер, томат, салат, домашний соус'
  },
  {
    cat: 'burger', slug: 'double-nano-burger', uz: 'Double Nano Burger', ru: 'Двойной Нано Бургер',
    price: 49000, img: '/assets/images/burger.jpg', popular: true,
    descUz: 'Ikki qavat go‘sht, ikki qavat pishloq, karamellangan piyoz.',
    descRu: 'Два слоя мяса, два слоя сыра, карамелизированный лук.',
    ingUz: 'Brioche bulochka, 2x mol go‘shti, 2x cheddar, karamellangan piyoz, sous',
    ingRu: 'Булочка бриошь, 2x говядина, 2x чеддер, карамелизированный лук, соус'
  },
  {
    cat: 'burger', slug: 'cheese-burst-burger', uz: 'Cheese Burst Burger', ru: 'Чиз Бёрст Бургер',
    price: 42000, old: 48000, img: '/assets/images/burger.jpg', popular: true,
    descUz: 'Ichidan eriydigan pishloq oqib chiqadigan imzo burgerimiz.',
    descRu: 'Наш фирменный бургер с тянущимся сыром внутри.',
    ingUz: 'Bulochka, mol go‘shti, erigan pishloq, pomidor, sous',
    ingRu: 'Булочка, говядина, плавленый сыр, томат, соус'
  },
  {
    cat: 'burger', slug: 'chicken-burger', uz: 'Chicken Burger', ru: 'Чикен Бургер',
    price: 35000, img: '/assets/images/burger.jpg',
    descUz: 'Xrustyashiy tovuq filesi, coleslaw va yengil sous.',
    descRu: 'Хрустящее куриное филе, коул-слоу и лёгкий соус.',
    ingUz: 'Bulochka, tovuq filesi, karam, coleslaw, sous',
    ingRu: 'Булочка, куриное филе, капуста, коул-слоу, соус'
  },
  {
    cat: 'burger', slug: 'bbq-bacon-burger', uz: 'BBQ Bacon Burger', ru: 'BBQ Бекон Бургер',
    price: 52000, img: '/assets/images/burger.jpg',
    descUz: 'Dudlangan bekon, BBQ sous va cheddar pishloq.',
    descRu: 'Копчёный бекон, соус BBQ и чеддер.',
    ingUz: 'Bulochka, mol go‘shti, bekon, cheddar, BBQ sous',
    ingRu: 'Булочка, говядина, бекон, чеддер, соус BBQ'
  },
  {
    cat: 'burger', slug: 'truffle-mushroom-burger', uz: 'Truffle Mushroom Burger', ru: 'Трюфель Грибной Бургер',
    price: 58000, img: '/assets/images/burger.jpg', isNew: true,
    descUz: 'Qovurilgan qo‘ziqorin, truffel mayonez va parmezan.',
    descRu: 'Обжаренные шампиньоны, трюфельный майонез и пармезан.',
    ingUz: 'Bulochka, mol go‘shti, qo‘ziqorin, truffel sous, parmezan',
    ingRu: 'Булочка, говядина, грибы, трюфельный соус, пармезан'
  },
  {
    cat: 'burger', slug: 'spicy-jalapeno-burger', uz: 'Spicy Jalapeno Burger', ru: 'Спайси Халапеньо Бургер',
    price: 44000, img: '/assets/images/burger.jpg',
    descUz: 'Achchiq jalapeno, chipotle sous va eritilgan pishloq.',
    descRu: 'Острый халапеньо, соус чипотле и плавленый сыр.',
    ingUz: 'Bulochka, mol go‘shti, jalapeno, chipotle, cheddar',
    ingRu: 'Булочка, говядина, халапеньо, чипотле, чеддер'
  },
  {
    cat: 'burger', slug: 'kids-mini-burger', uz: 'Kids Mini Burger', ru: 'Детский Мини Бургер',
    price: 24000, img: '/assets/images/burger.jpg',
    descUz: 'Kichik o‘lchamdagi yumshoq burger - bolalar uchun.',
    descRu: 'Мини-бургер с мягкой булочкой — для детей.',
    ingUz: 'Mini bulochka, mol go‘shti, pishloq, pomidor',
    ingRu: 'Мини-булочка, говядина, сыр, томат'
  },

  // --- pizza ---------------------------------------------------------------
  {
    cat: 'pizza', slug: 'margherita', uz: 'Margherita', ru: 'Маргарита',
    price: 52000, img: '/assets/images/pizza.jpg',
    descUz: 'San Marzano pomidori, mozzarella va yangi rayhon.',
    descRu: 'Томаты Сан-Марцано, моцарелла и свежий базилик.',
    ingUz: 'Xamir, pomidor sousi, mozzarella, rayhon',
    ingRu: 'Тесто, томатный соус, моцарелла, базилик'
  },
  {
    cat: 'pizza', slug: 'pepperoni', uz: 'Pepperoni', ru: 'Пепперони',
    price: 62000, img: '/assets/images/pizza.jpg', popular: true,
    descUz: 'Achchiq pepperoni va mozzarella bilan klassik pitsa.',
    descRu: 'Классическая пицца с пикантным пепперони и моцареллой.',
    ingUz: 'Xamir, pomidor sousi, mozzarella, pepperoni',
    ingRu: 'Тесто, томатный соус, моцарелла, пепперони'
  },
  {
    cat: 'pizza', slug: 'four-cheese', uz: 'Four Cheese', ru: 'Четыре Сыра',
    price: 68000, img: '/assets/images/pizza.jpg',
    descUz: 'Mozzarella, gorgonzola, parmezan va cheddar.',
    descRu: 'Моцарелла, горгонзола, пармезан и чеддер.',
    ingUz: 'Xamir, 4 xil pishloq, qaymoq sousi',
    ingRu: 'Тесто, 4 вида сыра, сливочный соус'
  },
  {
    cat: 'pizza', slug: 'chicken-bbq-pizza', uz: 'Chicken BBQ Pizza', ru: 'Пицца Чикен BBQ',
    price: 72000, img: '/assets/images/pizza.jpg',
    descUz: 'Grilda pishirilgan tovuq, BBQ sous, qizil piyoz.',
    descRu: 'Курица на гриле, соус BBQ, красный лук.',
    ingUz: 'Xamir, tovuq, BBQ sous, mozzarella, qizil piyoz',
    ingRu: 'Тесто, курица, соус BBQ, моцарелла, красный лук'
  },
  {
    cat: 'pizza', slug: 'veggie-pizza', uz: 'Veggie Pizza', ru: 'Овощная Пицца',
    price: 56000, img: '/assets/images/pizza.jpg',
    descUz: 'Bolgar qalampiri, qo‘ziqorin, zaytun va pomidor.',
    descRu: 'Болгарский перец, грибы, оливки и томаты.',
    ingUz: 'Xamir, sabzavotlar, mozzarella, zaytun',
    ingRu: 'Тесто, овощи, моцарелла, оливки'
  },
  {
    cat: 'pizza', slug: 'meat-lovers', uz: 'Meat Lovers', ru: 'Мясная',
    price: 78000, img: '/assets/images/pizza.jpg', popular: true,
    descUz: 'Mol go‘shti, tovuq, pepperoni va bekon.',
    descRu: 'Говядина, курица, пепперони и бекон.',
    ingUz: 'Xamir, mol go‘shti, tovuq, pepperoni, bekon, mozzarella',
    ingRu: 'Тесто, говядина, курица, пепперони, бекон, моцарелла'
  },

  // --- lavash --------------------------------------------------------------
  {
    cat: 'lavash', slug: 'nano-lavash', uz: 'Nano Lavash', ru: 'Нано Лаваш',
    price: 28000, img: '/assets/images/lavash.jpg', popular: true,
    descUz: 'Yupqa lavash, tovuq go‘shti, sabzavot va uy sousi.',
    descRu: 'Тонкий лаваш, курица, овощи и домашний соус.',
    ingUz: 'Lavash, tovuq, pomidor, bodring, sous',
    ingRu: 'Лаваш, курица, томат, огурец, соус'
  },
  {
    cat: 'lavash', slug: 'cheese-lavash', uz: 'Cheese Lavash', ru: 'Сырный Лаваш',
    price: 32000, img: '/assets/images/lavash.jpg',
    descUz: 'Ikki qavat pishloq va tovuq bilan issiq lavash.',
    descRu: 'Горячий лаваш с двойным сыром и курицей.',
    ingUz: 'Lavash, tovuq, 2x pishloq, sous',
    ingRu: 'Лаваш, курица, 2x сыр, соус'
  },
  {
    cat: 'lavash', slug: 'chicken-lavash', uz: 'Chicken Lavash', ru: 'Куриный Лаваш',
    price: 30000, img: '/assets/images/lavash.jpg',
    descUz: 'Marinadlangan tovuq va yangi sabzavotlar.',
    descRu: 'Маринованная курица и свежие овощи.',
    ingUz: 'Lavash, marinadlangan tovuq, sabzavot, sous',
    ingRu: 'Лаваш, маринованная курица, овощи, соус'
  },
  {
    cat: 'lavash', slug: 'spicy-lavash', uz: 'Spicy Lavash', ru: 'Острый Лаваш',
    price: 31000, img: '/assets/images/lavash.jpg',
    descUz: 'Achchiq sous, jalapeno va tovuq.',
    descRu: 'Острый соус, халапеньо и курица.',
    ingUz: 'Lavash, tovuq, jalapeno, achchiq sous',
    ingRu: 'Лаваш, курица, халапеньо, острый соус'
  },

  // --- chicken -------------------------------------------------------------
  {
    cat: 'chicken', slug: 'crispy-chicken-4', uz: 'Crispy Chicken 4 dona', ru: 'Хрустящая Курица 4 шт',
    price: 38000, img: '/assets/images/chicken.jpg',
    descUz: 'Maxsus ziravorlarda qovurilgan 4 dona tovuq.',
    descRu: '4 кусочка курицы в специальных специях.',
    ingUz: 'Tovuq, ziravorlar, un, o‘simlik yog‘i',
    ingRu: 'Курица, специи, мука, растительное масло'
  },
  {
    cat: 'chicken', slug: 'chicken-bucket-8', uz: 'Chicken Bucket 8 dona', ru: 'Ведро Курицы 8 шт',
    price: 68000, old: 76000, img: '/assets/images/chicken.jpg', popular: true,
    descUz: '8 dona xrustyashiy tovuq va 2 xil sous.',
    descRu: '8 кусочков хрустящей курицы и 2 соуса.',
    ingUz: 'Tovuq, ziravorlar, sous',
    ingRu: 'Курица, специи, соус'
  },
  {
    cat: 'chicken', slug: 'grilled-chicken', uz: 'Grilled Chicken', ru: 'Курица на Гриле',
    price: 45000, img: '/assets/images/chicken.jpg',
    descUz: 'Limon va o‘tlar bilan grilda pishirilgan tovuq.',
    descRu: 'Курица на гриле с лимоном и травами.',
    ingUz: 'Tovuq, limon, o‘tlar, zaytun moyi',
    ingRu: 'Курица, лимон, травы, оливковое масло'
  },
  {
    cat: 'chicken', slug: 'chicken-strips', uz: 'Chicken Strips', ru: 'Куриные Стрипсы',
    price: 34000, img: '/assets/images/chicken.jpg', isNew: true,
    descUz: 'Yumshoq tovuq striplari, xrustyashiy qobiqda.',
    descRu: 'Нежные куриные стрипсы в хрустящей панировке.',
    ingUz: 'Tovuq filesi, panirovka, sous',
    ingRu: 'Куриное филе, панировка, соус'
  },
  {
    cat: 'chicken', slug: 'hot-wings-6', uz: 'Hot Wings 6 dona', ru: 'Острые Крылья 6 шт',
    price: 36000, img: '/assets/images/chicken.jpg',
    descUz: 'Achchiq sousda 6 dona tovuq qanotchasi.',
    descRu: '6 куриных крылышек в остром соусе.',
    ingUz: 'Tovuq qanotchasi, achchiq sous, ziravorlar',
    ingRu: 'Куриные крылья, острый соус, специи'
  },

  // --- appetizers ----------------------------------------------------------
  {
    cat: 'appetizers', slug: 'mozzarella-sticks', uz: 'Mozzarella Sticks', ru: 'Палочки Моцарелла',
    price: 26000, img: '/assets/images/appetizers.jpg',
    descUz: '6 dona xrustyashiy mozzarella tayoqchasi.',
    descRu: '6 хрустящих палочек моцареллы.',
    ingUz: 'Mozzarella, panirovka, sous',
    ingRu: 'Моцарелла, панировка, соус'
  },
  {
    cat: 'appetizers', slug: 'onion-rings', uz: 'Onion Rings', ru: 'Луковые Кольца',
    price: 19000, img: '/assets/images/appetizers.jpg',
    descUz: 'Xrustyashiy piyoz halqalari va dipping sous.',
    descRu: 'Хрустящие луковые кольца и соус.',
    ingUz: 'Piyoz, panirovka, sous',
    ingRu: 'Лук, панировка, соус'
  },
  {
    cat: 'appetizers', slug: 'chicken-nuggets-9', uz: 'Chicken Nuggets 9 dona', ru: 'Наггетсы 9 шт',
    price: 24000, img: '/assets/images/appetizers.jpg', popular: true,
    descUz: '9 dona yumshoq tovuq naggetsi.',
    descRu: '9 нежных куриных наггетсов.',
    ingUz: 'Tovuq filesi, panirovka',
    ingRu: 'Куриное филе, панировка'
  },
  {
    cat: 'appetizers', slug: 'cheese-balls', uz: 'Cheese Balls', ru: 'Сырные Шарики',
    price: 22000, img: '/assets/images/appetizers.jpg',
    descUz: 'Ichida erigan pishloq bo‘lgan 6 dona sharik.',
    descRu: '6 шариков с плавленым сыром внутри.',
    ingUz: 'Pishloq, panirovka',
    ingRu: 'Сыр, панировка'
  },

  // --- fries ---------------------------------------------------------------
  {
    cat: 'fries', slug: 'classic-fries', uz: 'Classic Fries', ru: 'Картофель Фри',
    price: 16000, img: '/assets/images/fries.jpg', popular: true,
    descUz: 'Tashqarisi xrustyashiy, ichi yumshoq kartoshka.',
    descRu: 'Хрустящий снаружи и мягкий внутри картофель.',
    ingUz: 'Kartoshka, tuz',
    ingRu: 'Картофель, соль'
  },
  {
    cat: 'fries', slug: 'cheese-fries', uz: 'Cheese Fries', ru: 'Картофель с Сыром',
    price: 22000, img: '/assets/images/fries.jpg',
    descUz: 'Fri kartoshka ustida eritilgan pishloq sous.',
    descRu: 'Картофель фри с сырным соусом.',
    ingUz: 'Kartoshka, pishloq sous',
    ingRu: 'Картофель, сырный соус'
  },
  {
    cat: 'fries', slug: 'truffle-fries', uz: 'Truffle Fries', ru: 'Трюфельный Картофель',
    price: 26000, img: '/assets/images/fries.jpg', isNew: true,
    descUz: 'Truffel yog‘i, parmezan va maydanoz.',
    descRu: 'Трюфельное масло, пармезан и петрушка.',
    ingUz: 'Kartoshka, truffel yog‘i, parmezan',
    ingRu: 'Картофель, трюфельное масло, пармезан'
  },
  {
    cat: 'fries', slug: 'loaded-fries', uz: 'Loaded Fries', ru: 'Загруженный Картофель',
    price: 29000, img: '/assets/images/fries.jpg',
    descUz: 'Pishloq, bekon va jalapeno bilan.',
    descRu: 'С сыром, беконом и халапеньо.',
    ingUz: 'Kartoshka, pishloq, bekon, jalapeno',
    ingRu: 'Картофель, сыр, бекон, халапеньо'
  },

  // --- drinks --------------------------------------------------------------
  {
    cat: 'drinks', slug: 'lemonade', uz: 'Limonad', ru: 'Лимонад',
    price: 14000, img: '/assets/images/drinks.jpg', popular: true,
    descUz: 'Yangi limon va yalpiz bilan uy limonadi.',
    descRu: 'Домашний лимонад со свежим лимоном и мятой.',
    ingUz: 'Limon, yalpiz, suv, shakar',
    ingRu: 'Лимон, мята, вода, сахар'
  },
  {
    cat: 'drinks', slug: 'cola-05', uz: 'Cola 0.5', ru: 'Кола 0.5',
    price: 12000, img: '/assets/images/drinks.jpg',
    descUz: 'Sovuq gazlangan ichimlik 0.5 l.',
    descRu: 'Холодный газированный напиток 0.5 л.',
    ingUz: 'Gazlangan ichimlik',
    ingRu: 'Газированный напиток'
  },
  {
    cat: 'drinks', slug: 'iced-tea', uz: 'Iced Tea', ru: 'Холодный Чай',
    price: 13000, img: '/assets/images/drinks.jpg',
    descUz: 'Sovuq qora choy, limon va shaftoli bilan.',
    descRu: 'Холодный чёрный чай с лимоном и персиком.',
    ingUz: 'Choy, limon, shaftoli',
    ingRu: 'Чай, лимон, персик'
  },
  {
    cat: 'drinks', slug: 'milkshake', uz: 'Milkshake', ru: 'Молочный Коктейль',
    price: 24000, img: '/assets/images/drinks.jpg',
    descUz: 'Qaymoqli, vanil yoki shokoladli kokteyl.',
    descRu: 'Сливочный коктейль с ванилью или шоколадом.',
    ingUz: 'Sut, muzqaymoq, vanil',
    ingRu: 'Молоко, мороженое, ваниль'
  },

  // --- desserts ------------------------------------------------------------
  {
    cat: 'desserts', slug: 'chocolate-lava-cake', uz: 'Chocolate Lava Cake', ru: 'Шоколадный Лава Кейк',
    price: 26000, img: '/assets/images/dessert.jpg', popular: true,
    descUz: 'Ichidan oqib chiqadigan issiq shokoladli kek.',
    descRu: 'Тёплый шоколадный кекс с жидкой начинкой.',
    ingUz: 'Shokolad, tuxum, un, sariyog‘',
    ingRu: 'Шоколад, яйцо, мука, масло'
  },
  {
    cat: 'desserts', slug: 'cheesecake', uz: 'Cheesecake', ru: 'Чизкейк',
    price: 28000, img: '/assets/images/dessert.jpg',
    descUz: 'New York uslubidagi klassik chizkeyk.',
    descRu: 'Классический чизкейк в стиле Нью-Йорк.',
    ingUz: 'Krem pishloq, pechenye, sariyog‘',
    ingRu: 'Сливочный сыр, печенье, масло'
  },
  {
    cat: 'desserts', slug: 'brownie', uz: 'Brownie', ru: 'Брауни',
    price: 22000, img: '/assets/images/dessert.jpg',
    descUz: 'Zich shokoladli brauni, yong‘oq bilan.',
    descRu: 'Плотный шоколадный брауни с орехами.',
    ingUz: 'Shokolad, yong‘oq, un',
    ingRu: 'Шоколад, орехи, мука'
  },

  // --- combos --------------------------------------------------------------
  {
    cat: 'combos', slug: 'nano-combo', uz: 'Nano Combo', ru: 'Нано Комбо',
    price: 62000, old: 75000, img: '/assets/images/combo.jpg', popular: true,
    descUz: 'Nano Classic Burger + fri kartoshka + ichimlik.',
    descRu: 'Нано Классик Бургер + картофель фри + напиток.',
    ingUz: 'Burger, fri, ichimlik',
    ingRu: 'Бургер, фри, напиток'
  },
  {
    cat: 'combos', slug: 'family-combo', uz: 'Family Combo', ru: 'Семейное Комбо',
    price: 155000, old: 180000, img: '/assets/images/combo.jpg',
    descUz: '2 burger, 8 dona tovuq, 2 fri va 2 ichimlik.',
    descRu: '2 бургера, 8 кусочков курицы, 2 фри и 2 напитка.',
    ingUz: '2 burger, tovuq, 2 fri, 2 ichimlik',
    ingRu: '2 бургера, курица, 2 фри, 2 напитка'
  },
  {
    cat: 'combos', slug: 'student-combo', uz: 'Student Combo', ru: 'Студенческое Комбо',
    price: 39000, old: 46000, img: '/assets/images/combo.jpg', popular: true,
    descUz: 'Chicken Burger + kichik fri + cola.',
    descRu: 'Чикен Бургер + маленький фри + кола.',
    ingUz: 'Burger, fri, cola',
    ingRu: 'Бургер, фри, кола'
  },
  {
    cat: 'combos', slug: 'duo-combo', uz: 'Duo Combo', ru: 'Дуо Комбо',
    price: 99000, old: 115000, img: '/assets/images/combo.jpg',
    descUz: '2 burger, 2 fri va 2 ichimlik - ikki kishi uchun.',
    descRu: '2 бургера, 2 фри и 2 напитка — на двоих.',
    ingUz: '2 burger, 2 fri, 2 ichimlik',
    ingRu: '2 бургера, 2 фри, 2 напитка'
  }
];

const OPTIONS_BY_CATEGORY = {
  burger: [
    { group: 'extra', uz: 'Qo‘shimcha pishloq', ru: 'Дополнительный сыр', price: 6000 },
    { group: 'extra', uz: 'Bekon', ru: 'Бекон', price: 8000 },
    { group: 'extra', uz: 'Qo‘shimcha kotlet', ru: 'Дополнительная котлета', price: 12000 },
    { group: 'sauce', uz: 'Nano sous', ru: 'Соус Нано', price: 3000 }
  ],
  pizza: [
    { group: 'extra', uz: 'Qo‘shimcha pishloq', ru: 'Дополнительный сыр', price: 9000 },
    { group: 'extra', uz: 'Jalapeno', ru: 'Халапеньо', price: 4000 }
  ],
  fries: [
    { group: 'sauce', uz: 'Ketchup', ru: 'Кетчуп', price: 2000 },
    { group: 'sauce', uz: 'Pishloq sous', ru: 'Сырный соус', price: 4000 }
  ],
  drinks: [
    { group: 'extra', uz: 'Muz', ru: 'Лёд', price: 0 },
    { group: 'extra', uz: 'Limon', ru: 'Лимон', price: 1000 }
  ],
  chicken: [
    { group: 'sauce', uz: 'BBQ sous', ru: 'Соус BBQ', price: 3000 },
    { group: 'sauce', uz: 'Achchiq sous', ru: 'Острый соус', price: 3000 }
  ]
};

const INGREDIENTS = [
  { uz: 'Mol go‘shti', ru: 'Говядина', unit: 'g', stock: 25000, low: 5000, cost: 95, supplier: 'Meat House' },
  { uz: 'Tovuq filesi', ru: 'Куриное филе', unit: 'g', stock: 20000, low: 4000, cost: 42, supplier: 'Chicken Farm' },
  { uz: 'Brioche bulochka', ru: 'Булочка бриошь', unit: 'pcs', stock: 300, low: 60, cost: 2800, supplier: 'Bakery Plus' },
  { uz: 'Cheddar pishloq', ru: 'Сыр чеддер', unit: 'g', stock: 9000, low: 2000, cost: 78, supplier: 'Dairy Co' },
  { uz: 'Pomidor', ru: 'Томат', unit: 'g', stock: 12000, low: 2500, cost: 18, supplier: 'Fresh Market' },
  { uz: 'Salat bargi', ru: 'Лист салата', unit: 'g', stock: 4000, low: 1000, cost: 15, supplier: 'Fresh Market' },
  { uz: 'Nano sous', ru: 'Соус Нано', unit: 'ml', stock: 15000, low: 3000, cost: 9, supplier: 'Sauce Lab' },
  { uz: 'Kartoshka', ru: 'Картофель', unit: 'g', stock: 30000, low: 6000, cost: 12, supplier: 'Fresh Market' },
  { uz: 'Pizza xamiri', ru: 'Тесто для пиццы', unit: 'pcs', stock: 120, low: 30, cost: 3500, supplier: 'Bakery Plus' },
  { uz: 'Mozzarella', ru: 'Моцарелла', unit: 'g', stock: 8000, low: 1500, cost: 85, supplier: 'Dairy Co' },
  { uz: 'Ichimlik stakan', ru: 'Стакан для напитка', unit: 'pcs', stock: 500, low: 100, cost: 900, supplier: 'Pack Service' },
  { uz: 'Qadoqlash qutisi', ru: 'Упаковочная коробка', unit: 'pcs', stock: 600, low: 120, cost: 1200, supplier: 'Pack Service' }
];

const RECIPES = [
  { slug: 'nano-classic-burger', items: [['Brioche bulochka', 1], ['Mol go‘shti', 150], ['Cheddar pishloq', 30], ['Pomidor', 40], ['Salat bargi', 20], ['Nano sous', 30], ['Qadoqlash qutisi', 1]] },
  { slug: 'double-nano-burger', items: [['Brioche bulochka', 1], ['Mol go‘shti', 300], ['Cheddar pishloq', 60], ['Nano sous', 40], ['Qadoqlash qutisi', 1]] },
  { slug: 'cheese-burst-burger', items: [['Brioche bulochka', 1], ['Mol go‘shti', 150], ['Cheddar pishloq', 60], ['Pomidor', 30], ['Qadoqlash qutisi', 1]] },
  { slug: 'chicken-burger', items: [['Brioche bulochka', 1], ['Tovuq filesi', 140], ['Salat bargi', 30], ['Nano sous', 30], ['Qadoqlash qutisi', 1]] },
  { slug: 'nano-combo', items: [['Brioche bulochka', 1], ['Mol go‘shti', 150], ['Cheddar pishloq', 30], ['Kartoshka', 120], ['Ichimlik stakan', 1], ['Qadoqlash qutisi', 1]] },
  { slug: 'classic-fries', items: [['Kartoshka', 180], ['Qadoqlash qutisi', 1]] },
  { slug: 'pepperoni', items: [['Pizza xamiri', 1], ['Mozzarella', 120], ['Qadoqlash qutisi', 1]] },
  { slug: 'nano-lavash', items: [['Tovuq filesi', 120], ['Pomidor', 40], ['Salat bargi', 20], ['Nano sous', 30], ['Qadoqlash qutisi', 1]] },
  { slug: 'chicken-bucket-8', items: [['Tovuq filesi', 600], ['Qadoqlash qutisi', 1]] }
];

const PROMOCODES = [
  { code: 'NANO10', type: 'percent', value: 10, min: 50000 },
  { code: 'FIRST15', type: 'percent', value: 15, min: 80000 },
  { code: 'FREEDEL', type: 'fixed', value: 12000, min: 60000 }
];

const ZONES = [
  { name: 'Markaz', fee: 12000, min: 25000, eta: 35 },
  { name: 'Yakkasaroy', fee: 15000, min: 30000, eta: 45 },
  { name: 'Chilonzor', fee: 18000, min: 35000, eta: 55 }
];

async function seedCatalog() {
  for (const category of CATEGORIES) {
    await db.query(
      `INSERT INTO categories (slug, name_uz, name_ru, icon, sort_order)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (slug) DO NOTHING`,
      [category.slug, category.uz, category.ru, category.icon, category.order]
    );
  }

  const categoryRows = await db.many('SELECT id, slug FROM categories');
  const categoryMap = new Map(categoryRows.map((row) => [row.slug, row.id]));

  let index = 0;
  for (const product of PRODUCTS) {
    index += 1;
    const discount = product.old ? Math.round(((product.old - product.price) / product.old) * 100) : 0;
    const inserted = await db.one(
      `INSERT INTO products (category_id, slug, name_uz, name_ru, description_uz, description_ru,
         ingredients_uz, ingredients_ru, image_url, price, old_price, discount_percent, rating,
         review_count, is_popular, is_new, prep_minutes, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       ON CONFLICT (slug) DO NOTHING
       RETURNING id`,
      [
        categoryMap.get(product.cat), product.slug, product.uz, product.ru,
        product.descUz, product.descRu, product.ingUz, product.ingRu, product.img,
        product.price, product.old || null, discount,
        product.rating || (4.5 + ((index % 5) * 0.1)).toFixed(1),
        product.reviewCount || (12 + (index * 7) % 90),
        Boolean(product.popular), Boolean(product.isNew), product.prep || 15, index
      ]
    );
    if (!inserted) continue;

    const options = OPTIONS_BY_CATEGORY[product.cat] || [];
    for (let optionIndex = 0; optionIndex < options.length; optionIndex += 1) {
      const option = options[optionIndex];
      await db.query(
        `INSERT INTO product_options (product_id, group_name, name_uz, name_ru, price, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [inserted.id, option.group, option.uz, option.ru, option.price, optionIndex]
      );
    }
  }
}

async function seedSettings() {
  const settings = await settingsService.getSettings(true);
  const existing = await db.many('SELECT key FROM restaurant_settings');
  const existingKeys = new Set(existing.map((row) => row.key));
  for (const [key, value] of Object.entries(settingsService.DEFAULTS)) {
    if (existingKeys.has(key)) continue;
    await db.query(
      'INSERT INTO restaurant_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
      [key, JSON.stringify(value)]
    );
  }
  return settings;
}

async function seedInventory() {
  const count = await db.one('SELECT count(*)::int AS count FROM ingredients');
  if (count.count > 0) return;

  const ids = new Map();
  for (const ingredient of INGREDIENTS) {
    const row = await db.one(
      `INSERT INTO ingredients (name_uz, name_ru, unit, stock, low_stock_threshold, cost_per_unit, supplier)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [ingredient.uz, ingredient.ru, ingredient.unit, ingredient.stock, ingredient.low, ingredient.cost, ingredient.supplier]
    );
    ids.set(ingredient.uz, row.id);
  }

  const products = await db.many('SELECT id, slug FROM products');
  const productMap = new Map(products.map((row) => [row.slug, row.id]));
  for (const recipe of RECIPES) {
    const productId = productMap.get(recipe.slug);
    if (!productId) continue;
    for (const [name, quantity] of recipe.items) {
      const ingredientId = ids.get(name);
      if (!ingredientId) continue;
      await db.query(
        `INSERT INTO product_recipes (product_id, ingredient_id, quantity)
         VALUES ($1,$2,$3) ON CONFLICT (product_id, ingredient_id) DO NOTHING`,
        [productId, ingredientId, quantity]
      );
    }
  }
}

async function seedPromosAndZones() {
  for (const promo of PROMOCODES) {
    await db.query(
      `INSERT INTO promocodes (code, type, value, min_total, max_uses, valid_to)
       VALUES ($1,$2,$3,$4,200, now() + interval '6 months')
       ON CONFLICT (code) DO NOTHING`,
      [promo.code, promo.type, promo.value, promo.min]
    );
  }

  const zones = await db.one('SELECT count(*)::int AS count FROM delivery_zones');
  if (zones.count === 0) {
    for (const zone of ZONES) {
      await db.query(
        'INSERT INTO delivery_zones (name, fee, min_order, eta_minutes) VALUES ($1,$2,$3,$4)',
        [zone.name, zone.fee, zone.min, zone.eta]
      );
    }
  }
}

/** Demo reviews so the storefront has real, stored testimonials. */
async function seedDemoReviews() {
  if (config.isProduction) return;
  const existing = await db.one('SELECT count(*)::int AS count FROM reviews');
  if (existing.count > 0) return;

  const customerRole = await db.one("SELECT id FROM roles WHERE code = 'customer'");
  const demo = [
    { phone: '+998900000001', name: 'Aziz Karimov', rating: 5, comment: "Burgerlar juda mazali, kuryer 25 daqiqada yetkazdi. Nano Combo - eng yaxshi tanlov." },
    { phone: '+998900000002', name: 'Dilnoza Rasulova', rating: 5, comment: "Oshxona toza, taomlar issiq keladi. Lavash va limonad ajoyib." },
    { phone: '+998900000003', name: 'Sardor Tursunov', rating: 4, comment: "Narxlar munosib, sifat yuqori. Pitsa juda mazali, yana buyurtma qilaman." }
  ];

  for (let i = 0; i < demo.length; i += 1) {
    const item = demo[i];
    let user = await db.one('SELECT * FROM users WHERE phone = $1', [item.phone]);
    if (!user) {
      user = await db.one(
        `INSERT INTO users (role_id, phone, full_name, phone_verified_at) VALUES ($1,$2,$3, now()) RETURNING *`,
        [customerRole.id, item.phone, item.name]
      );
    }
    const order = await db.one(
      `INSERT INTO orders (order_number, customer_id, status, subtotal, delivery_fee, total,
         payment_method, payment_status, customer_name, phone, address, delivered_at, created_at)
       VALUES ($1,$2,'DELIVERED',62000,12000,74000,'cash','paid',$3,$4,$5, now() - ($6::int * interval '1 day'), now() - ($6::int * interval '1 day'))
       ON CONFLICT (order_number) DO NOTHING RETURNING *`,
      [`DEMO-${1000 + i}`, user.id, item.name, item.phone, 'Toshkent, Demo ko‘chasi 1', i + 1]
    );
    if (!order) continue;
    await db.query(
      `INSERT INTO reviews (order_id, customer_id, rating, comment) VALUES ($1,$2,$3,$4)
       ON CONFLICT (order_id) DO NOTHING`,
      [order.id, user.id, item.rating, item.comment]
    );
  }
}

async function bootstrapAdmin() {
  const existing = await db.one(
    `SELECT count(*)::int AS count FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.code IN ('super_admin','admin')`
  );
  if (existing.count > 0) return null;
  if (!config.adminEmail || !config.adminPassword) {
    console.warn('[seed] No admin exists. Set ADMIN_EMAIL and ADMIN_PASSWORD, or use /staff-login.html setup.');
    return null;
  }
  const role = await db.one("SELECT id FROM roles WHERE code = 'super_admin'");
  const passwordHash = await security.hashPassword(config.adminPassword);
  const user = await db.one(
    `INSERT INTO users (role_id, email, full_name, password_hash, status)
     VALUES ($1, lower($2), 'Super Admin', $3, 'active')
     ON CONFLICT (email) DO NOTHING RETURNING *`,
    [role.id, config.adminEmail, passwordHash]
  );
  if (user) {
    await db.query(
      `INSERT INTO employees (user_id, position, hired_at, approved_at)
       VALUES ($1, 'Super Admin', CURRENT_DATE, now())`,
      [user.id]
    );
    console.log(`[seed] Super admin created: ${config.adminEmail}`);
  }
  return user;
}

async function ensureSeed() {
  await seedCatalog();
  await seedSettings();
  await seedInventory();
  await seedPromosAndZones();
  await seedDemoReviews();
  await bootstrapAdmin();
}

if (require.main === module) {
  ensureSeed()
    .then(() => {
      console.log('[seed] done');
      return db.close();
    })
    .then(() => process.exit(0))
    .catch((error) => {
      console.error('[seed] failed:', error);
      process.exit(1);
    });
}

module.exports = { ensureSeed, bootstrapAdmin, PRODUCTS, CATEGORIES };
