import { computeSeatingAllocation, SeatNode, AdjacencyEdge } from '../services/seatingEngine.js';

export const DEV_72_STUDENTS: Array<{ registrationNumber: string; fullName: string }> = [
  { registrationNumber: '24091A0501', fullName: 'SHAIK ABDUL MOEES' },
  { registrationNumber: '24091A0502', fullName: 'MOPURI ABHINAY' },
  { registrationNumber: '24091A0510', fullName: 'MITTE AKHIL' },
  { registrationNumber: '24091A0513', fullName: 'KOORANNA GARI AKHILAMMA' },
  { registrationNumber: '24091A0518', fullName: 'MANIYAR ANEES' },
  { registrationNumber: '24091A0519', fullName: 'MUDE ANIL NAIK' },
  { registrationNumber: '24091A0520', fullName: 'POTTIPOGU ANIL' },
  { registrationNumber: '24091A0521', fullName: 'POLUDASU ANIRUDH JAGANNATH' },
  { registrationNumber: '24091A0523', fullName: 'NENAVATH ANJANEYULU NAIK' },
  { registrationNumber: '24091A0525', fullName: 'A ANUSHA' },
  { registrationNumber: '24091A0526', fullName: 'B ANUSHA' },
  { registrationNumber: '24091A0527', fullName: 'MULLA ARSHAD BASHA' },
  { registrationNumber: '24091A0531', fullName: 'YENUGULA ASHOK LARA' },
  { registrationNumber: '24091A0535', fullName: 'SHAIK ATHIKA' },
  { registrationNumber: '24091A0540', fullName: 'KANISETTY BHARATH KUMAR' },
  { registrationNumber: '24091A0542', fullName: 'PULASANI BHARATHI' },
  { registrationNumber: '24091A0544', fullName: 'JAKKALA BHAVANI' },
  { registrationNumber: '24091A0545', fullName: 'GUNDAM BHAVITHA REDDY' },
  { registrationNumber: '24091A0546', fullName: 'B BHUVANA' },
  { registrationNumber: '24091A0547', fullName: 'MUSTIPALLI CHAITHYA SAI' },
  { registrationNumber: '24091A0550', fullName: 'KAPPALA CHANDRA SEKHAR' },
  { registrationNumber: '24091A0557', fullName: 'YEKKALA CHETHAN SAI' },
  { registrationNumber: '24091A0558', fullName: 'M CHINMAYANANDA' },
  { registrationNumber: '24091A0561', fullName: 'MALE DEEPIKA' },
  { registrationNumber: '24091A0562', fullName: 'NAGURU DEEPIKA' },
  { registrationNumber: '24091A0564', fullName: 'BANGI DEVA KUMAR' },
  { registrationNumber: '24091A0570', fullName: 'KUKKALA DILEEP KUMAR' },
  { registrationNumber: '24091A0571', fullName: 'MODU PALLI DILEEP' },
  { registrationNumber: '24091A0580', fullName: 'MANDLA GANESH KUMAR' },
  { registrationNumber: '24091A0583', fullName: 'BASHIKALA GEETHIKA' },
  { registrationNumber: '24091A0586', fullName: 'KATIPOGU GIRI PRASAD' },
  { registrationNumber: '24091A0588', fullName: 'MEESARAGANDA GNANA VARSHINI' },
  { registrationNumber: '24091A0589', fullName: 'SIRIGIRI GOPAL REDDY' },
  { registrationNumber: '24091A0594', fullName: 'BANDE GURU JANU' },
  { registrationNumber: '24091A05A2', fullName: 'PILLI HARINI' },
  { registrationNumber: '24091A05A3', fullName: 'SOMULA HARITHA' },
  { registrationNumber: '24091A05A5', fullName: 'CHINTHAKAYALA HARSHANI' },
  { registrationNumber: '24091A05AJ', fullName: 'KALURI HEPSIBHA' },
  { registrationNumber: '24091A05AN', fullName: 'MARAS INDRA' },
  { registrationNumber: '24091A05AP', fullName: 'MULA PALLI INTIYAZ HUSSAIN' },
  { registrationNumber: '24091A05B4', fullName: 'CHINTHA JYOSHNA' },
  { registrationNumber: '24091A05B6', fullName: 'HANUMANTHARAYAPPA GARI KANCHANA' },
  { registrationNumber: '24091A05BB', fullName: 'KONDA KASIESWARI' },
  { registrationNumber: '24091A05BC', fullName: 'KURUVA KAVITHA' },
  { registrationNumber: '24091A05BD', fullName: 'SAVAL KAVITHA' },
  { registrationNumber: '24091A05BK', fullName: 'SHAIK KOUSARUNNISA' },
  { registrationNumber: '24091A05BN', fullName: 'NULAKACHANDANAM KRISHNA MOHAN' },
  { registrationNumber: '24091A05BU', fullName: 'JINKA LIKHITHA' },
  { registrationNumber: '24091A05BX', fullName: 'GAMPALAUPPARA LOKESH' },
  { registrationNumber: '24091A05C1', fullName: 'CHALLA MADHU JAHNAVI' },
  { registrationNumber: '24091A05C2', fullName: 'JANGAM MADHU SUDHAN REDDY' },
  { registrationNumber: '24091A05C3', fullName: 'SYED MADIHA NOORAIN' },
  { registrationNumber: '24091A05C5', fullName: 'NANDAVARAM MAHALAKSHMI' },
  { registrationNumber: '24091A05C7', fullName: 'SHAIK MAHAMMED MEHEER' },
  { registrationNumber: '24091A05C8', fullName: 'SIMHANAGARI MAHIDHARA CHARYULU' },
  { registrationNumber: '24091A05C9', fullName: 'BOLLU MAHIDHAR' },
  { registrationNumber: '24091A05CB', fullName: 'BOYA MALLIKA' },
  { registrationNumber: '24091A05CC', fullName: 'PAIDIKALA MAMATHA' },
  { registrationNumber: '24091A05CF', fullName: 'KETHAGANI MANI DIVYA' },
  { registrationNumber: '24091A05CK', fullName: 'GOPISETTY MANJUSHA' },
  { registrationNumber: '24091A05CN', fullName: 'KASIREDDY MANOHAR REDDY' },
  { registrationNumber: '24091A05CT', fullName: 'GUNDAMPALLI MERCY PARIMALA' },
  { registrationNumber: '24091A05CU', fullName: 'TADIMARRI MOHAMMAD GHOUSE FARHAAN' },
  { registrationNumber: '24091A05D5', fullName: 'SUGALI MUDAVATH MAHESH NAIK' },
  { registrationNumber: '24091A05D7', fullName: 'SHAIK NABRA SALMAN' },
  { registrationNumber: '24091A05D8', fullName: 'CHAKALI NAGA GOURI' },
  { registrationNumber: '24091A05DA', fullName: 'GAJULA NAGA SAI MADHURI' },
  { registrationNumber: '25095A0501', fullName: 'S ABU BAKKAR' },
  { registrationNumber: '25095A0506', fullName: 'BYALLA DURGA LAKSHMI NARASIMHA' },
  { registrationNumber: '25095A0509', fullName: 'CHEEKATI HARSHITHA' },
  { registrationNumber: '25095A0515', fullName: 'KARNA LAVANYA' },
  { registrationNumber: '25095A0524', fullName: 'BARRENKALA NAGA PREETHI' },
];

function buildRoom3010(): { seats: SeatNode[]; adjacencies: AdjacencyEdge[] } {
  const seats: SeatNode[] = [];
  const adjacencies: AdjacencyEdge[] = [];
  const map = new Map<string, string>();
  for (let r = 1; r <= 5; r++) {
    for (let b = 1; b <= 3; b++) {
      for (let c = 1; c <= 5; c++) {
        const id = `3010-R${r}-B${b}-C${c}`;
        map.set(`${r}-${b}-${c}`, id);
        seats.push({
          id,
          classroomId: 'room-3010',
          row: r,
          bench: b,
          chair: c,
          seatCode: `R${r}-B${b}-C${c}`,
        });
      }
    }
  }
  for (const s of seats) {
    const right = map.get(`${s.row}-${s.bench}-${s.chair + 1}`);
    if (right) adjacencies.push({ seatId: s.id, adjacentSeatId: right });
    const back = map.get(`${s.row + 1}-${s.bench}-${s.chair}`);
    if (back) adjacencies.push({ seatId: s.id, adjacentSeatId: back });
  }
  return { seats, adjacencies };
}

const { seats, adjacencies } = buildRoom3010();
const { allocations, setDistribution } = computeSeatingAllocation({
  students: DEV_72_STUDENTS.map((s) => ({ studentId: s.registrationNumber, sectionId: 'A1' })),
  seats,
  adjacencies,
  seed: 'rgmcet-test-72-a1',
});

export const DEV_72_ALLOCATION_MAP = new Map(
  allocations.map((a) => [a.studentId, a])
);

export const DEV_72_SET_DISTRIBUTION = setDistribution;
