import moment from 'moment';

// Uma semana é identificada pelo ano ISO, que pode diferir do ano da data civil.
export function inicioSemanaISO(semana, ano) {
  const numeroSemana = Number(semana);
  const numeroAno = Number(ano);
  const referencia = moment(`${numeroAno}-01-04`, 'YYYY-MM-DD', true);
  if (!referencia.isValid() || !Number.isInteger(numeroSemana) || numeroSemana < 1 || numeroSemana > referencia.isoWeeksInYear()) {
    throw new Error('Semana ou ano ISO inválido.');
  }
  return referencia.startOf('isoWeek').add(numeroSemana - 1, 'weeks');
}

export function intervaloSemanaISO(semana, ano) {
  const inicio = inicioSemanaISO(semana, ano);
  const fim = inicio.clone().endOf('isoWeek');
  return {
    inicio: inicio.format('YYYY-MM-DD'),
    fim: fim.format('YYYY-MM-DD'),
    anosCivis: [...new Set([inicio.year(), fim.year()])],
  };
}

export function navegarSemanaISO(semana, ano, direcao) {
  const data = inicioSemanaISO(semana, ano).add(direcao, 'weeks');
  return { semana: data.isoWeek(), ano: data.isoWeekYear() };
}

export function pertenceSemanaISO(data, semana, ano) {
  const dia = moment(String(data || '').slice(0, 10), 'YYYY-MM-DD', true);
  return dia.isValid() && dia.isoWeek() === Number(semana) && dia.isoWeekYear() === Number(ano);
}

export function dataLocalHoje() {
  return moment().format('YYYY-MM-DD');
}

export function dataCivilValida(data) {
  return typeof data === 'string' && moment(data, 'YYYY-MM-DD', true).isValid();
}
