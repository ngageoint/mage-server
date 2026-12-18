import { TestBed } from '@angular/core/testing';
import { ExportService } from './export.service';
import { Export, ExportFormat, ExportRequest, ExportStatus, getSummaryBounds } from './entities.export';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { HttpClient, provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';

function stubExport(id: string): Export {
  return {
    id,
    exportType: 'kml',
    url: `/api/exports/mine/${id}`,
    status: ExportStatus.Running,
    options: {}
  };
}

describe('ExportService', () => {
  let httpTestingController: HttpTestingController;
  let service: ExportService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [],
      providers: [ExportService, provideHttpClient(withInterceptorsFromDi()), provideHttpClientTesting()]
    });

    TestBed.inject(HttpClient);
    httpTestingController = TestBed.inject(HttpTestingController);
    service = TestBed.inject(ExportService);
  });

  afterEach(() => {
    httpTestingController.verify();
  });

  it('should fetch my exports and publish them', () => {
    const data: Export[] = [stubExport('1')];

    service.fetchExports().subscribe(exports => {
      expect(exports).toEqual(data);
    });

    const req = httpTestingController.expectOne('/api/exports/mine');
    expect(req.request.method).toEqual('GET');
    req.flush(data);

    service.exports$.subscribe(exports => {
      expect(exports).toHaveSize(1);
    });
  });

  it('should create an export scoped to an event', () => {
    const request: ExportRequest = {
      format: ExportFormat.KML,
      observations: {}
    };
    const created = stubExport('2');

    service.export(5, request).subscribe(e => {
      expect(e).toEqual(created);
    });

    const req = httpTestingController.expectOne('/api/events/5/exports');
    expect(req.request.method).toEqual('POST');
    req.flush(created);
  });

  it('should delete an export', () => {
    service.deleteExport('3').subscribe();

    const req = httpTestingController.expectOne('/api/exports/mine/3');
    expect(req.request.method).toEqual('DELETE');
    req.flush(null);
  });
});

describe('getSummaryBounds', () => {
  const t = (iso: string) => new Date(iso).getTime();

  function exportWithSummary(summary?: Export['summary']): Export {
    return { ...stubExport('s'), summary };
  }

  it('should return null bounds when there is no summary', () => {
    expect(getSummaryBounds(exportWithSummary())).toEqual({ start: null, end: null });
  });

  it('should return null bounds when summary has neither observations nor locations', () => {
    expect(getSummaryBounds(exportWithSummary({}))).toEqual({ start: null, end: null });
  });

  it('should use observation timestamps when only observations are present', () => {
    const bounds = getSummaryBounds(exportWithSummary({
      observations: { count: 1, startTimestamp: '2024-01-01T00:00:00.000Z', endTimestamp: '2024-01-02T00:00:00.000Z' }
    }));
    expect(bounds).toEqual({ start: t('2024-01-01T00:00:00.000Z'), end: t('2024-01-02T00:00:00.000Z') });
  });

  it('should use location timestamps when only locations are present', () => {
    const bounds = getSummaryBounds(exportWithSummary({
      locations: { count: 1, startTimestamp: '2024-02-01T00:00:00.000Z', endTimestamp: '2024-02-02T00:00:00.000Z' }
    }));
    expect(bounds).toEqual({ start: t('2024-02-01T00:00:00.000Z'), end: t('2024-02-02T00:00:00.000Z') });
  });

  it('should use the earliest start and latest end across observations and locations', () => {
    const bounds = getSummaryBounds(exportWithSummary({
      observations: { count: 1, startTimestamp: '2024-01-05T00:00:00.000Z', endTimestamp: '2024-01-10T00:00:00.000Z' },
      locations: { count: 1, startTimestamp: '2024-01-03T00:00:00.000Z', endTimestamp: '2024-01-08T00:00:00.000Z' }
    }));
    expect(bounds).toEqual({ start: t('2024-01-03T00:00:00.000Z'), end: t('2024-01-10T00:00:00.000Z') });
  });

  it('should pick the extremes when observations span the locations', () => {
    const bounds = getSummaryBounds(exportWithSummary({
      observations: { count: 1, startTimestamp: '2024-01-01T00:00:00.000Z', endTimestamp: '2024-01-31T00:00:00.000Z' },
      locations: { count: 1, startTimestamp: '2024-01-10T00:00:00.000Z', endTimestamp: '2024-01-20T00:00:00.000Z' }
    }));
    expect(bounds).toEqual({ start: t('2024-01-01T00:00:00.000Z'), end: t('2024-01-31T00:00:00.000Z') });
  });

  it('should ignore invalid timestamps', () => {
    const bounds = getSummaryBounds(exportWithSummary({
      observations: { count: 1, startTimestamp: 'not-a-date', endTimestamp: 'also-bad' },
      locations: { count: 1, startTimestamp: '2024-03-01T00:00:00.000Z', endTimestamp: '2024-03-02T00:00:00.000Z' }
    }));
    expect(bounds).toEqual({ start: t('2024-03-01T00:00:00.000Z'), end: t('2024-03-02T00:00:00.000Z') });
  });
});