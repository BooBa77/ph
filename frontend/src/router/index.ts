import { createRouter, createWebHistory } from 'vue-router'

import { offlineRedirect } from '@/offline/navigation'
import { useAuthStore } from '@/stores/auth'
import { useOfflineStore } from '@/stores/offline'
import HomeView from '@/views/HomeView.vue'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'home',
      component: HomeView,
      meta: { requiresAuth: true },
    },
    {
      path: '/auth',
      name: 'auth',
      // Ленивая загрузка: код AuthView попадёт в отдельный чанк,
      // который скачается только при первом заходе на /auth.
      component: () => import('@/views/AuthView.vue'),
      // hideHeader — на /auth шапку не показываем (юзер не залогинен).
      meta: { requiresAuth: false, hideHeader: true },
    },
    {
      // Раздел «Личный кабинет». Родительский роут — layout (ProfileView).
      // Дети рендерятся в <RouterView> внутри ProfileView.
      path: '/profile',
      component: () => import('@/views/profile/ProfileView.vue'),
      // redirect — при заходе на /profile (без раздела) перекидываем
      // на первый раздел. Чтобы /profile не был «пустой страницей».
      redirect: '/profile/personal',
      // requiresAuth стоит на родителе. Guard проверяет через
      // to.matched.some(...) — тогда детям не надо дублировать meta.
      meta: { requiresAuth: true },
      children: [
        {
          // path БЕЗ ведущего слэша — иначе Vue Router посчитает
          // его абсолютным (/personal в корне). Так — /profile/personal.
          path: 'personal',
          name: 'profile-personal',
          component: () => import('@/views/profile/sections/PersonalInfo.vue'),
        },
        {
          // Календарь пользователя: пока текущий месяц, дальше — отметки
          // и события по дням.
          path: 'calendar',
          name: 'profile-calendar',
          component: () => import('@/views/profile/sections/UserCalendar.vue'),
        },
        {
          // Спортивный опыт: альпинизм, скайраннинг, спортивный туризм.
          // Отдельной вкладкой, потому что это девятнадцать списков.
          path: 'sport',
          name: 'profile-sport',
          component: () => import('@/views/profile/sections/SportExperience.vue'),
        },
        {
          // Снаряжение: личный каталог предметов с весом. Из него в походе
          // собирается общественное снаряжение, а вес рюкзака считается
          // по этим числам.
          path: 'gear',
          name: 'profile-gear',
          component: () => import('@/views/profile/sections/UserGear.vue'),
        },
        {
          // Питание: кулинарная книга — блюда и их состав. Продукты —
          // общий справочник, блюда личные.
          path: 'meals',
          name: 'profile-meals',
          component: () => import('@/views/profile/sections/UserMeals.vue'),
        },
        {
          // Поиск рецептов по опубликованным книгам (14.12.2026). Отдельный
          // адрес, а не вкладка внутри книги: на выдачу можно дать ссылку,
          // а фильтры не сбрасываются при возврате «назад» из рецепта.
          path: 'meals/search',
          name: 'profile-meals-search',
          component: () => import('@/views/profile/sections/UserMealsSearch.vue'),
        },
        {
          // Чек-листы: шаблоны снаряжения, продуктов и аптечки. В поход
          // из шаблона попадает копия, поэтому это раздел профиля, а не
          // похода — шаблон живёт вне походов.
          path: 'checklists',
          name: 'profile-checklists',
          component: () => import('@/views/profile/sections/UserChecklists.vue'),
        },
        {
          // Настройки: сессии устройств и сезонная анимация.
          path: 'settings',
          name: 'profile-settings',
          component: () => import('@/views/profile/sections/UserSettings.vue'),
        },
      ],
    },
    {
      // Экран «нет связи»: сюда разворачивает, когда в офлайне нет ни одного
      // сохранённого текущего похода. Адрес настоящий, чтобы баннер и меню
      // могли на него ссылаться, а «назад» не зацикливался.
      path: '/offline',
      name: 'offline',
      component: () => import('@/views/OfflineView.vue'),
      meta: { requiresAuth: true },
    },
    {
      // Контакты: поиск людей по имени. Профиль человека — отдельный
      // адрес: на него ведут ссылки из походов и из поиска.
      path: '/people',
      name: 'people',
      component: () => import('@/views/people/PeopleSearch.vue'),
      meta: { requiresAuth: true },
    },
    {
      // Экран диалога: полная переписка — личная или чат похода.
      // Адрес отдельный, а не раскрытие в правой колонке: переписке нужна
      // своя страница, на которую можно дать ссылку (23.11.2026).
      path: '/messages/:id',
      name: 'messages',
      component: () => import('@/views/messages/MessageView.vue'),
      meta: { requiresAuth: true },
    },
    {
      // Достижения чужого человека (02.12.2026): разряды, категории,
      // инструкторские допущения, лицензия и особые достижения. Гость
      // видит только заполненное — пустые секции прячет сам компонент.
      // Отдельный адрес, как у остальных публичных разделов: на него можно
      // дать ссылку, а меню подсвечивает ровно один пункт.
      path: '/people/:id/achievements',
      name: 'person-achievements',
      component: () => import('@/views/people/PersonProfile.vue'),
      meta: { requiresAuth: true, sidebar: 'person', personSection: 'achievements' },
    },
    {
      // Публичный профиль: имя, город, «на сайте с». Личного здесь нет.
      //
      // `meta.sidebar = 'person'` — режим общего каркаса (01.12.2026): на
      // этом адресе сайдбар и мобильное меню показывают публичные разделы
      // человека, а не мои. Режим объявлен маршрутом, а не выводится из
      // загруженных данных: иначе при медленной сети меню успело бы
      // показаться «моим» и перерисоваться.
      //
      // **Разделы чужого профиля (02.12.2026)** — отдельные адреса, а не
      // якоря и не вкладки внутри одной страницы: на раздел можно дать
      // ссылку, «назад» ведёт в соседний раздел, а меню подсвечивает
      // открытый пункт. Все разделы рисует один `PersonProfile`:
      // шапка человека общая, меняется содержимое по `meta.personSection`.
      // Компонент один, поэтому переход между разделами не перезагружает
      // профиль и не мигает колонкой.
      path: '/people/:id/trips',
      name: 'person-trips',
      component: () => import('@/views/people/PersonProfile.vue'),
      meta: { requiresAuth: true, sidebar: 'person', personSection: 'trips' },
    },
    {
      // «Кулинарная книга» чужого человека (14.12.2026): опубликованные
      // рецепты по системным группам. Отдельный адрес, как у остальных
      // публичных разделов: ссылку можно дать, меню подсвечивает пункт.
      // Видимость пункта решает `publishedDishesCount` из `/users/:id`.
      path: '/people/:id/dishes',
      name: 'person-dishes',
      component: () => import('@/views/people/PersonProfile.vue'),
      meta: { requiresAuth: true, sidebar: 'person', personSection: 'dishes' },
    },
    {
      path: '/people/:id/shared-trips',
      name: 'person-shared-trips',
      component: () => import('@/views/people/PersonProfile.vue'),
      meta: { requiresAuth: true, sidebar: 'person', personSection: 'shared-trips' },
    },
    {
      path: '/people/:id/trip-mates',
      name: 'person-trip-mates',
      component: () => import('@/views/people/PersonProfile.vue'),
      meta: { requiresAuth: true, sidebar: 'person', personSection: 'trip-mates' },
    },
    {
      // Объекты, которые человек создал (06.12.2026). Пункт меню появляется
      // только у того, кто что-то завёл: пустой раздел в чужом профиле —
      // обманка, поэтому видимость решает `objectsCount` из `/users/:id`.
      // Адрес отдельный, как у остальных публичных разделов: ссылку можно
      // дать, меню подсвечивает ровно один пункт.
      path: '/people/:id/objects',
      name: 'person-objects',
      component: () => import('@/views/people/PersonProfile.vue'),
      meta: { requiresAuth: true, sidebar: 'person', personSection: 'objects' },
    },
    {
      path: '/people/:id',
      name: 'person',
      component: () => import('@/views/people/PersonProfile.vue'),
      meta: { requiresAuth: true, sidebar: 'person', personSection: 'profile' },
    },
    {
      // Раздел «Походы». Корень — свои походы, анонсы чужих — отдельной
      // страницей: смешанная лента заставляла бы искать свои походы среди
      // чужих. Адреса у разделов отдельные, поэтому переделка разметки
      // меню не трогает ссылки.
      path: '/trips',
      component: () => import('@/views/trips/TripsView.vue'),
      meta: { requiresAuth: true },
      children: [
        {
          // Пустой путь — сам `/trips`. Отдельный redirect здесь не нужен:
          // корень раздела и есть «Мои походы».
          path: '',
          name: 'trips-mine',
          component: () => import('@/views/trips/MyTrips.vue'),
        },
        {
          path: 'announces',
          name: 'trips-announces',
          component: () => import('@/views/trips/TripAnnounces.vue'),
        },
        {
          path: 'new',
          name: 'trips-create',
          component: () => import('@/views/trips/CreateTrip.vue'),
        },
        {
          // Сам поход: общая рамка и вкладки внутри.:id объявлен после
          // статических путей — иначе '/trips/new' стал бы походом с id 'new'.
          path: ':id',
          name: 'trip',
          component: () => import('@/views/trips/TripView.vue'),
        },
        {
          // Правка похода. Отдельный адрес, а не режим внутри страницы:
          // форму можно открыть в новой вкладке, а «назад» из неё
          // возвращает в поход, а не в середину чужого экрана.
          path: ':id/edit',
          name: 'trip-edit',
          component: () => import('@/views/trips/TripEdit.vue'),
        },
      ],
    },
    {
      // «Треки и маршруты» (15.12.2026): раздел верхнего уровня с пунктом
      // в общем меню. Пока страница-заглушка с заголовком — сам раздел
      // наполняется отдельным шагом, но адрес уже объявлен, чтобы кнопка
      // в сайдбаре и гамбургере вела на настоящий маршрут, а не в никуда.
      path: '/tracks',
      name: 'tracks',
      component: () => import('@/views/tracks/TracksView.vue'),
      meta: { requiresAuth: true },
    },
    {
      // Топология «Троп» (22.12.2026): граф из принятых треков. Экран
      // автора — всем, экран контролёра — только топографу; право всё
      // равно проверяет сервер, страница показывает его 403.
      path: '/tracks/topology',
      name: 'tracks-topology',
      component: () => import('@/views/tracks/TopologyView.vue'),
      props: { mode: 'author' },
      meta: { requiresAuth: true },
    },
    {
      path: '/tracks/topology/control',
      name: 'tracks-topology-control',
      component: () => import('@/views/tracks/TopologyView.vue'),
      props: { mode: 'control' },
      meta: { requiresAuth: true },
    },
    {
      // «Маршруты» (21.12.2026): список, карточка и форма — вложенные адреса,
      // чтобы пункт меню подсвечивался на всём разделе. Путь `new` объявлен
      // раньше `:id`, иначе создание приняли бы за маршрут с id «new».
      path: '/routes',
      component: () => import('@/views/routes/RoutesLayout.vue'),
      meta: { requiresAuth: true },
      children: [
        {
          path: '',
          name: 'routes',
          component: () => import('@/views/routes/RoutesView.vue'),
        },
        {
          path: 'new',
          name: 'route-create',
          component: () => import('@/views/routes/RouteFormView.vue'),
        },
        {
          path: ':id',
          name: 'route-detail',
          component: () => import('@/views/routes/RouteDetailView.vue'),
        },
        {
          path: ':id/edit',
          name: 'route-edit',
          component: () => import('@/views/routes/RouteFormView.vue'),
        },
      ],
    },
    {
      // «Объекты»: справочник мест, куда идут в поход (03.12.2026).
      // Выбранный объект живёт в `?object=<id>`, поэтому адрес страницы
      // один, а состояние — в query: ссылкой на вершину можно поделиться,
      // и перезагрузка карточку не сбрасывает.
      path: '/objects',
      name: 'objects',
      component: () => import('@/views/objects/ObjectsView.vue'),
      meta: { requiresAuth: true },
    },
    {
      /**
       * Админка: один вход в меню и разделы внутри него.
       *
       * Решение заказчика 30.10.2026: ссылка на админку живёт в общем меню.
       * Ведёт она в корень раздела (`/admin`) — оглавление со списком
       * экранов, чтобы меню не росло с каждым новым админским экраном,
       * а сами экраны добавлялись строкой ниже.
       *
       * **Вложенность нужна ради подсветки**: пункт меню ведёт в `/admin`,
       * и RouterLink считает такую ссылку активной на дочерних адресах
       * (`/admin/gear`, `/admin/activities`). Отдельными маршрутами верхнего
       * уровня подсветки бы не было.
       *
       * **Доступ проверяет бэкенд**: список админов захардкожен, чужим
       * админские ручки отвечают 403 своим текстом. Фронт выводит пункт меню
       * по флагу `user.isAdmin` — это видимость по тому же списку, а не
       * право; `requiresAuth` на родителе закрывает и оглавление.
       */
      path: '/admin',
      component: () => import('@/views/admin/AdminLayout.vue'),
      meta: { requiresAuth: true },
      children: [
        {
          // `path: ''` — сам `/admin`: оглавление разделов админки.
          path: '',
          name: 'admin-home',
          component: () => import('@/views/admin/AdminHome.vue'),
        },
        {
          // Модерация иконок активностей: заявки пользователей и варианты
          // иконок, включая погашенные.
          path: 'activities',
          name: 'admin-activities',
          component: () => import('@/views/admin/ActivityModeration.vue'),
        },
        {
          // Справочник типов снаряжения (Stage A): типы и их характеристики.
          // Экран — ещё и редактор, поэтому отдельная страница, а не модалка
          // в «Модерации иконок».
          path: 'gear',
          name: 'admin-gear',
          component: () => import('@/views/admin/GearTypesAdmin.vue'),
        },
        {
          // Справочник продуктов питания (14.12.2026): создание, правка,
          // архив. Удаления нет — на продукт ссылаются рецепты.
          path: 'products',
          name: 'admin-products',
          component: () => import('@/views/admin/AdminProducts.vue'),
        },
        {
          // Обмен справочником книгой XLSX (04.12.2026): выгрузка, проверка,
          // загрузка. Единственный объектовский экран админки: «Новые объекты
          // сайта» убраны 05.12.2026, новинки и так видны в книге строкой
          // «создать».
          path: 'objects/exchange',
          name: 'admin-objects-exchange',
          component: () => import('@/views/admin/ObjectExchange.vue'),
        },
        {
          // «Географическое сообщество» (05.12.2026): назначение и отзыв
          // групп картографов и исследователей. До этого членство заводилось
          // только SQL.
          path: 'community',
          name: 'admin-community',
          component: () => import('@/views/admin/ObjectCommunity.vue'),
        },
      ],
    },
  ],
})

/**
 * Глобальный before-each guard.
 *
 * Выполняется перед каждым переходом. Задачи:
 *   1. Один раз за жизнь приложения сделать bootstrap.
 *   2. Не пустить неавторизованного на requiresAuth-роут — редирект на /auth.
 *   3. Не пустить авторизованного на /auth — редирект на /.
 *
 * Про requiresAuth и вложенные роуты:
 *   Vue Router НЕ наследует meta от родителя к детям. Поэтому проверяем
 *   через to.matched — это массив всех роутов в цепочке (родитель + дети).
 *   Если ХОТЬ ОДИН требует авторизации — требуем. Так достаточно поставить
 *   requiresAuth один раз — на /profile, и все его дети попадают под защиту.
 */
router.beforeEach(async (to) => {
  const auth = useAuthStore()
  const offline = useOfflineStore()

  // Bootstrap один раз.
  if (!auth.isBootstrapped) {
    await auth.bootstrap()
  }

  const requiresAuth = to.matched.some((r) => r.meta.requiresAuth === true)

  // Не залогинен, а роут требует авторизации → на /auth.
  if (requiresAuth && !auth.isAuthenticated) {
    return { name: 'auth' }
  }

  // Залогинен, а идёт на /auth → на /.
  if (to.name === 'auth' && auth.isAuthenticated) {
    return { name: 'home' }
  }

  /*
   * Офлайн: доступен только текущий по датам поход.
   *
   * Список текущих живёт в IndexedDB, поэтому ждём `init` — без него guard
   * решал бы по пустому массиву и разворачивал даже на сохранённый поход.
   * Всё остальное — «не видно либо не активно»: меню показывает только
   * «Походы», а прямые адреса разворачиваются сюда же.
   */
  await offline.init()

  if (offline.isOffline) {
    const tripId = typeof to.params.id === 'string' ? to.params.id : ''
    // `null` из чистой функции — «пускать»; guard ждёт `undefined`, а не `null`.
    return offlineRedirect(to.name, tripId, offline.currentTripIds) ?? undefined
  }

  return true
})

export default router
