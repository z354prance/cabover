// The guide: how Cabover works, opened from the ? in the top bar.
import { h, sheet } from './ui.mjs';
import * as P from './prefs.mjs';

const p = (...t) => h('p', {}, ...t);
const ul = (...items) => h('ul', {}, items.filter(Boolean).map(i => h('li', {}, i)));
const b = t => h('b', {}, t);

function sections(ctx) {
  const prime = P.on('prime');
  return [
    ['Getting around', [
      p('Cabover keeps your whole business year in one place: loads, fuel, expenses, receipts, the weekly deductions from your settlements', P.on('students') ? ', and your students.' : '.'),
      ul([b('+ Add'), ' (top right) adds anything. On the Fuel, Trips, Expenses or Costs & settlements page it opens that form straight away; on Receipts it opens the camera.'],
        [b('Search everything'), ' (top of every page, or press / on a keyboard) looks through every entry in the year you’re viewing: places, customers, trip numbers, amounts, notes.'],
        [b('The year menu'), ' at the top switches years. An entry dated in another year saves into that year.'],
        ['Cabover runs in your web browser on any phone, tablet or computer. To put it on your phone’s home screen next to your other apps:'],
        [b('iPhone or iPad:'), ' in Safari, tap the Share button, then “Add to Home Screen”.'],
        [b('Android:'), ' in Chrome, tap the ⋮ menu, then “Add to home screen” (some phones say “Install app”). Samsung Internet: the ☰ menu, then “Add page to” → “Home screen”.'],
        ['It opens full screen with your logo as the icon, and keeps working where there’s no signal.']),
    ]],
    ['Logging fuel', [
      p('Log every fill-up as Diesel', P.on('reefer') ? ', Reefer' : '', ' or DEF. Enter gallons and the price per gallon, or the total; Cabover works out the rest.'),
      ul(['Enter the ', b('odometer'), ' and Cabover counts the miles since your last full fill and shows your mpg. Untick “Filled the tank” on a partial fill so it doesn’t throw mpg off.'],
        ['The ', b('trip number'), ' ties the fuel to a load, so each trip shows what it really kept.'],
        P.on('byState') ? ['End “Where” with the state (like “Pilot, Joplin, MO”), or tap “Use my location for the state”, to get fuel-by-state totals.'] : null),
    ]],
    ['Trips', [
      p('Each load with its trip number, pickup, delivery, customer, miles and pay. Line haul plus fuel surcharge fills in the total.'),
      ul(['A trip’s ', b('kept'), ' is its pay minus the fuel and expenses logged with the same trip number. Truck and fixed costs count for the year, not per trip.'],
        ['On the Trips page, ', b('Least kept'), ' and ', b('Best rate'), ' show which loads are worth taking again.'],
        [b('Load check'), ' tells you before you take a load whether it covers its fuel, running costs and share of the truck.']),
    ]],
    ['Expenses and receipts', [
      p('Anything you pay for yourself: lumpers, repairs, tolls, scales, meals, supplies. The category feeds the tax worksheet.'),
      ul(['Every expense in the list has a ', b('camera'), ' button and an ', b('upload'), ' button for its receipt. You can add one while you’re logging the expense too.'],
        [b('Snap now, sort later:'), ' + Add → Snap a receipt saves the photo to Receipts. Cabover can read the total, gallons and date from it and turn it into a fuel stop or an expense.'],
        ['Receipt photos are shrunk before they’re saved and kept encrypted. Every one is printed inside the tax package report.']),
    ]],
    ['Load paperwork and your share of line haul', [
      p('+ Add → ', b('Read load paperwork'), ' turns rate confirmations into trips. Only what’s printed on the paper is filled in (miles go in as dispatched; you add miles driven). Choose one PDF to open the trip, or a stack to check them in a list and save the ones you tick.'),
      ul(['Landstar rate confirmations and BCO Load Detail sheets are read in full. Other carriers’ and brokers’ rate confirmations are read by their usual labels (rate, fuel surcharge, miles, pickup and delivery), and anything it isn’t sure of is flagged.'],
        ['A load that’s already in your trips is flagged and left unticked, so nothing gets counted twice.'],
        [b('Paid a percentage?'), ' Set your share of line haul under 100 in Settings → How you run. Each load then has Line haul booked and Your %; type the %, and your line haul and total pay are worked out, with fuel surcharge and accessorials at 100%.'],
        [b('Your carrier'), ' (Settings → How you run) sets the fee groups for settlement lines and the deductions a new usual week starts with: Prime, Landstar, or another carrier.'],
        ['Home can show how each month covered its fixed costs, who got the load money, and fuel surcharge against fuel. Reports has a Monthly summary, month by month like a spreadsheet.']),
    ]],
    ['Settlement statements', [
      prime ? p(b('Prime statements'), ' read themselves in: open the PDF from + Add → Read statements. Cabover fills in the week’s deductions (truck payment, insurance, permits, mileage charge…), Prime’s fuel discounts and other Prime pay, and checks every number against Prime’s printed totals before you save.')
        : p('Open your carrier’s settlement PDF from + Add → Read statements. The first week, you say what each line is; after that Cabover remembers, so later weeks fill themselves in.'),
      ul(['You always get a review screen first. Reading the same week again replaces it instead of counting it twice.'],
        ['Fuel, DEF and washes on the statement are skipped, because they’re already in your own fuel log.'],
        ['Scanned statements (pictures of the pages) are read too.'],
        prime ? ['Another carrier? The guided import learns their statement after the first week.'] : null),
    ]],
    ['Truck and fixed costs', [
      p('What comes out of each settlement every week: the truck payment or lease, insurance, permits, fees, escrow.'),
      ul(['Your ', b('usual week'), ' is the template a new week starts from. Leave an amount blank for lines that change, like a mileage charge.'],
        ['Statements fill these weeks in for you; type a week in only when you don’t have the statement.']),
    ]],
    ['How the numbers work', [
      ul([b('Kept'), ' = pay (freight, fuel surcharge, other carrier pay', P.on('students') ? ', training pay' : '', ') − fuel − expenses − truck and fixed costs', P.on('students') ? ' − student pay' : '', '.'],
        [b('Fuel'), ' is what you paid at the pump minus fuel discounts from your settlements.'],
        [b('Break-even'), ' is the rate per mile a load has to pay just to cover costs. Cabover works it out (every cost divided by your miles), or you can set your own under Settings → How you run.'],
        ['On Home, tap any month in “Money in and out” to see exactly what made it up.']),
    ]],
    ['Taxes', [
      p('Money & taxes estimates your profit after per diem, self-employment tax and income tax, and how much to set aside for each quarterly payment and when it’s due.'),
      p('It’s a planning tool based on what you’ve logged, not tax advice. Check the numbers with your tax preparer before you file or pay.'),
    ]],
    ['Reports', [
      p('Reports shows any report right on the page (profit & loss, trip profitability, revenue by customer, fuel by month and state, expense detail, fixed costs, the tax worksheet) for a month, a quarter, the year or your own dates. Download any of them as a PDF to print or send.'),
      p('The ', b('tax package'), ' puts everything your preparer needs in one PDF, with every receipt photo inside, numbered and matched to its entry.'),
    ]],
    ['Maintenance', [
      p('Track oil, filters, grease, the DOT inspection, anything you service: every so many miles, months, or both. Cabover counts down from the odometer on your latest fuel stop and puts anything coming due on Home.'),
    ]],
    ['No signal', [
      p('Once you’ve signed in on a device, you can keep logging in a dead zone. Entries are saved on that device and sent when you’re back in range; a bar at the top says how many are waiting. Reading statements and receipt photos needs a connection.'),
    ]],
    ...(ctx.isAdmin ? [['Make it yours', [
      ul(['Settings → Business → Look and layout: your logo, a ready-made look or your own colour, fonts, corners, spacing, text size, the sidebar and headline cards, and whether Cabover starts light or dark.'],
        ['Settings → Business → Reports: the colour, the band under the title, where your logo sits and a footer line on every PDF.'],
        ['Settings → How you run: what Home shows, in what order and how wide; the menu’s order and what’s in it; and the three phone tabs beside +.'],
        ['These are for everyone in your business. Light or dark can still be switched on each device.']),
    ]]] : []),
    ['People, sign-in and your data', [
      ul(ctx.isAdmin ? ['Settings → People invites someone with a link to choose their own password, and sets what they can do: viewers can look, members can log, admins can also change settings.'] : null,
        ['Settings → Your sign-in adds an authenticator app or a passkey.'],
        ['Settings → Your data downloads everything, receipts included, any time. You can also take it home and run Cabover yourself for free.']),
    ]],
  ];
}

export function openHelp(ctx) {
  sheet('How Cabover works', () => h('div', { class: 'guide' },
    sections(ctx).map(([title, body], i) => h('details', { open: i === 0 }, h('summary', {}, title), h('div', { class: 'gbody' }, body)))));
}
