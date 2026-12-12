export type RenderRequest = {
	type: "RENDER";
	id: number;
	content: string;
	fromExample: boolean;
};

export type RenderResponse =
	| {
			type: "RESULT";
			id: number;
			html: string;
			simplified: boolean;
	  }
	| {
			type: "ERROR";
			id: number;
			message: string;
	  };

export type WorkerMessage = RenderRequest;
export type MainMessage = RenderResponse;
