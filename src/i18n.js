export const STRINGS = {
  en: {
    about: 'About me',
    contacts: 'Contacts',
    soundOn: 'Sound on',
    soundOff: 'Sound off',
    hint: 'Scroll or swipe to walk along the wall · click a work to step closer',
    hintTouch: 'Swipe to walk along the wall · tap a work to step closer',
    focusHint: 'Click again, scroll or press Esc to step back',
    prev: 'Previous',
    next: 'Next',
    close: 'Close',
    loading: 'Opening the gallery',
    intro: 'Entrance',
    end: 'Exit',
    room: 'Room',
    writeMe: 'Write to me',
    noWebgl: 'Your browser cannot show the 3D gallery, so here is a simple list of the works.',
    skip: 'Skip to the list of works',
    works: 'Works',
  },
  uk: {
    about: 'Про мене',
    contacts: 'Контакти',
    soundOn: 'Звук увімкнено',
    soundOff: 'Звук вимкнено',
    hint: 'Гортайте або проведіть, щоб іти вздовж стіни · натисніть на роботу, щоб підійти ближче',
    hintTouch: 'Проведіть, щоб іти вздовж стіни · торкніться роботи, щоб підійти ближче',
    focusHint: 'Натисніть ще раз, прокрутіть або Esc, щоб відійти',
    prev: 'Назад',
    next: 'Далі',
    close: 'Закрити',
    loading: 'Відчиняємо галерею',
    intro: 'Вхід',
    end: 'Вихід',
    room: 'Зала',
    writeMe: 'Напишіть мені',
    noWebgl: 'Ваш браузер не може показати 3D-галерею, тож ось простий список робіт.',
    skip: 'Перейти до списку робіт',
    works: 'Роботи',
  },
};

export function initialLang() {
  const saved = localStorage.getItem('lang');
  if (saved === 'en' || saved === 'uk') return saved;
  return (navigator.language || '').toLowerCase().startsWith('uk') ? 'uk' : 'en';
}
